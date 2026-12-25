-- Fastt Supabase integrity layer.
-- Apply after the Drizzle-generated PostgreSQL schema.

CREATE OR REPLACE FUNCTION fastt_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	NEW."updatedAt" = now();
	RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fastt_require_policy_assignment_category_match()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM "PolicyGroup"
		WHERE "PolicyGroup"."id" = NEW."policyGroupId"
			AND "PolicyGroup"."category" = NEW."category"
	) THEN
		RAISE EXCEPTION 'POLICY_ASSIGNMENT_CATEGORY_MISMATCH';
	END IF;

	RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fastt_prevent_policy_group_category_drift()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF EXISTS (
		SELECT 1
		FROM "PolicyAssignment"
		WHERE "PolicyAssignment"."policyGroupId" = NEW."id"
			AND "PolicyAssignment"."category" <> NEW."category"
	) THEN
		RAISE EXCEPTION 'POLICY_GROUP_CATEGORY_HAS_ASSIGNMENTS';
	END IF;

	RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fastt_prevent_policy_assignment_overlap()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NEW."isActive" = true
		AND NEW."effectiveFrom" IS NOT NULL
		AND NEW."effectiveTo" IS NOT NULL
		AND EXISTS (
			SELECT 1
			FROM "PolicyAssignment" existing
			WHERE existing."id" <> NEW."id"
				AND existing."isActive" = true
				AND existing."scope" = NEW."scope"
				AND existing."scopeId" = NEW."scopeId"
				AND existing."category" = NEW."category"
				AND COALESCE(existing."channel", '__default__') = COALESCE(NEW."channel", '__default__')
				AND existing."effectiveFrom" IS NOT NULL
				AND existing."effectiveTo" IS NOT NULL
				AND daterange(existing."effectiveFrom", existing."effectiveTo", '[]')
					&& daterange(NEW."effectiveFrom", NEW."effectiveTo", '[]')
		) THEN
		RAISE EXCEPTION 'POLICY_ASSIGNMENT_ACTIVE_RANGE_OVERLAP';
	END IF;

	RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fastt_assert_positive_stay_range()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NEW."checkOut" <= NEW."checkIn" THEN
		RAISE EXCEPTION 'INVALID_STAY_RANGE';
	END IF;

	RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fastt_assert_positive_booking_range()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NEW."checkOutDate" <= NEW."checkInDate" THEN
		RAISE EXCEPTION 'INVALID_BOOKING_DATE_RANGE';
	END IF;

	RETURN NEW;
END;
$$;

-- GeoPlace.slug is a local segment. canonicalPath is always derived from the
-- hierarchy so direct writes cannot recreate a globally-unique-slug model.
CREATE OR REPLACE FUNCTION fastt_derive_geo_place_canonical_path()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	parent_path text;
BEGIN
	NEW."slug" := trim(BOTH '-' FROM regexp_replace(lower(trim(NEW."slug")), '[^a-z0-9]+', '-', 'g'));
	IF NEW."slug" !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' THEN
		RAISE EXCEPTION 'GEO_PLACE_INVALID_ROUTE_SEGMENT';
	END IF;

	IF NEW."parentId" IS NULL THEN
		NEW."canonicalPath" := NEW."slug";
	ELSE
		IF NEW."parentId" = NEW."id" THEN
			RAISE EXCEPTION 'GEO_PLACE_PARENT_CANNOT_BE_SELF';
		END IF;

		IF TG_OP = 'UPDATE' AND EXISTS (
			WITH RECURSIVE descendants AS (
				SELECT "id" FROM "GeoPlace" WHERE "parentId" = NEW."id"
				UNION ALL
				SELECT child."id"
				FROM "GeoPlace" child
				INNER JOIN descendants parent ON child."parentId" = parent."id"
			)
			SELECT 1 FROM descendants WHERE "id" = NEW."parentId"
		) THEN
			RAISE EXCEPTION 'GEO_PLACE_HIERARCHY_CYCLE';
		END IF;

		SELECT "canonicalPath" INTO parent_path
		FROM "GeoPlace"
		WHERE "id" = NEW."parentId";
		IF parent_path IS NULL THEN
			RAISE EXCEPTION 'GEO_PLACE_PARENT_NOT_FOUND';
		END IF;
		NEW."canonicalPath" := parent_path || '/' || NEW."slug";
	END IF;

	RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fastt_propagate_geo_place_canonical_path()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF OLD."canonicalPath" IS DISTINCT FROM NEW."canonicalPath" THEN
		UPDATE "GeoPlace" child
		SET "canonicalPath" = NEW."canonicalPath" || '/' || child."slug"
		WHERE child."parentId" = NEW."id"
			AND child."canonicalPath" IS DISTINCT FROM NEW."canonicalPath" || '/' || child."slug";
	END IF;
	RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION fastt_enforce_marketplace_publication_boundary()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	product_class text;
BEGIN
	IF TG_TABLE_NAME = 'ProductContent' THEN
		SELECT "dataClass" INTO product_class FROM "Product" WHERE "id" = NEW."productId";
		IF product_class IS NULL THEN
			RAISE EXCEPTION 'PRODUCT_CONTENT_REQUIRES_PRODUCT';
		END IF;
		IF NEW."dataClass" IS DISTINCT FROM product_class THEN
			RAISE EXCEPTION 'PRODUCT_CONTENT_DATA_CLASS_MISMATCH';
		END IF;
		RETURN NEW;
	END IF;

	IF TG_TABLE_NAME = 'Product' THEN
		IF NEW."publicationState" <> 'published' THEN
			RETURN NEW;
		END IF;
		IF NOT EXISTS (
			SELECT 1
			FROM "Product" product
			INNER JOIN "Provider" provider ON provider."id" = product."providerId"
			WHERE product."id" = NEW."id"
				AND product."dataClass" = 'production'
				AND provider."accountPurpose" = 'commercial'
				AND provider."dataClassification" = 'production'
		) THEN
			RAISE EXCEPTION 'PUBLIC_PRODUCT_PROVIDER_NOT_ELIGIBLE';
		END IF;
		RETURN NEW;
	END IF;

	IF TG_TABLE_NAME = 'Provider' THEN
		IF (NEW."accountPurpose" <> 'commercial' OR NEW."dataClassification" <> 'production')
			AND EXISTS (
				SELECT 1
				FROM "Product" product
				WHERE product."providerId" = NEW."id"
					AND product."dataClass" = 'production'
					AND product."publicationState" = 'published'
			) THEN
			RAISE EXCEPTION 'PROVIDER_HAS_PUBLISHED_PRODUCTION_PRODUCTS';
		END IF;
		RETURN NEW;
	END IF;

	RETURN NEW;
END;
$$;

DO $$
DECLARE
	table_name text;
BEGIN
	FOREACH table_name IN ARRAY ARRAY[
		'ProviderDocument',
		'ProviderTaxConfiguration',
		'ProviderPaymentAccount',
		'ProviderIntegrationConnection',
		'ProviderIntegrationCertification',
		'ProviderComplianceAssignment',
		'ProviderConfigurationState',
		'ProviderInvitation',
		'ProductOperationalSurface',
		'VariantRoomProfile',
		'TourSlotProfile',
		'TourTicketType',
		'BookingVoucher',
		'ProductCategory',
		'ProductCategoryLink',
		'ProductReview',
		'DailyInventory',
		'RatePlanConditionState',
		'CommercialRuleSet',
		'CommercialRule',
		'PricingBulkOperationJob',
		'PricingBulkOperationItem',
		'TaxFeeDefinition',
		'FinancialExceptionRecord',
		'RefundHandoffRecord',
		'PaymentTransaction',
		'ReconciliationMatch',
		'ProviderFinancialProfile',
		'FinancialProviderSummary',
		'ProviderPayableSnapshot',
		'PayoutRecord',
		'ProviderStatement'
	]
	LOOP
		EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', 'trg_' || table_name || '_touch_updatedAt', table_name);
		EXECUTE format(
			'CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION fastt_touch_updated_at()',
			'trg_' || table_name || '_touch_updatedAt',
			table_name
		);
	END LOOP;
END;
$$;

ALTER TABLE "PolicyGroup"
	ADD CONSTRAINT "PolicyGroup_category_check"
	CHECK ("category" IN ('Cancellation', 'Payment', 'CheckIn', 'NoShow'));

ALTER TABLE "Policy"
	ADD CONSTRAINT "Policy_status_check"
	CHECK ("status" IN ('draft', 'active', 'archived')),
	ADD CONSTRAINT "Policy_version_positive_check"
	CHECK ("version" >= 1),
	ADD CONSTRAINT "Policy_effective_range_check"
	CHECK ("effectiveFrom" IS NULL OR "effectiveTo" IS NULL OR "effectiveFrom" <= "effectiveTo");

ALTER TABLE "PolicyAssignment"
	ADD CONSTRAINT "PolicyAssignment_scope_check"
	CHECK ("scope" IN ('product', 'variant', 'rate_plan')),
	ADD CONSTRAINT "PolicyAssignment_category_check"
	CHECK ("category" IN ('Cancellation', 'Payment', 'CheckIn', 'NoShow')),
	ADD CONSTRAINT "PolicyAssignment_effective_range_pair_check"
	CHECK (("effectiveFrom" IS NULL AND "effectiveTo" IS NULL) OR ("effectiveFrom" IS NOT NULL AND "effectiveTo" IS NOT NULL)),
	ADD CONSTRAINT "PolicyAssignment_effective_range_order_check"
	CHECK ("effectiveFrom" IS NULL OR "effectiveTo" IS NULL OR "effectiveFrom" <= "effectiveTo");

ALTER TABLE "CancellationTier"
	ADD CONSTRAINT "CancellationTier_days_positive_check"
	CHECK ("daysBeforeArrival" >= 0),
	ADD CONSTRAINT "CancellationTier_penalty_type_check"
	CHECK ("penaltyType" IN ('percentage', 'fixed', 'nights', 'none')),
	ADD CONSTRAINT "CancellationTier_penalty_amount_check"
	CHECK ("penaltyAmount" IS NULL OR "penaltyAmount" >= 0);

ALTER TABLE "PolicyRule"
	ADD CONSTRAINT "PolicyRule_key_required_check"
	CHECK (length(trim("ruleKey")) > 0);

ALTER TABLE "VariantCapacity"
	ADD CONSTRAINT "VariantCapacity_occupancy_range_check"
	CHECK ("minOccupancy" >= 0 AND "maxOccupancy" >= "minOccupancy");

ALTER TABLE "VariantInventoryConfig"
	ADD CONSTRAINT "VariantInventoryConfig_positive_units_check"
	CHECK ("defaultTotalUnits" >= 0 AND "horizonDays" > 0);

ALTER TABLE "DailyInventory"
	ADD CONSTRAINT "DailyInventory_nonnegative_check"
	CHECK ("totalInventory" >= 0 AND "reservedCount" >= 0 AND "reservedCount" <= "totalInventory");

ALTER TABLE "EffectiveAvailability"
	ADD CONSTRAINT "EffectiveAvailability_nonnegative_check"
	CHECK (
		"totalUnits" >= 0
		AND "heldUnits" >= 0
		AND "bookedUnits" >= 0
		AND "availableUnits" >= 0
	);

ALTER TABLE "InventoryLock"
	ADD CONSTRAINT "InventoryLock_quantity_positive_check"
	CHECK ("quantity" > 0);

ALTER TABLE "Booking"
	ADD CONSTRAINT "Booking_guest_counts_check"
	CHECK ("numAdults" >= 0 AND "numChildren" >= 0 AND ("numAdults" + "numChildren") > 0),
	ADD CONSTRAINT "Booking_total_nonnegative_check"
	CHECK ("totalAmount" >= 0);

ALTER TABLE "BookingLineItem"
	ADD CONSTRAINT "BookingLineItem_guest_counts_check"
	CHECK ("adults" >= 0 AND "children" >= 0 AND ("adults" + "children") > 0),
	ADD CONSTRAINT "BookingLineItem_amounts_nonnegative_check"
	CHECK ("subtotalAmount" >= 0 AND "taxAmount" >= 0 AND "totalAmount" >= 0);

ALTER TABLE "RatePlanOccupancyPolicy"
	ADD CONSTRAINT "RatePlanOccupancyPolicy_effective_range_check"
	CHECK ("effectiveFrom" <= "effectiveTo"),
	ADD CONSTRAINT "RatePlanOccupancyPolicy_occupancy_check"
	CHECK ("baseAdults" >= 0 AND "baseChildren" >= 0),
	ADD CONSTRAINT "RatePlanOccupancyPolicy_amounts_nonnegative_check"
	CHECK ("baseAmount" >= 0 AND "extraAdultValue" >= 0 AND "childValue" >= 0);

ALTER TABLE "CommercialRuleSet"
	ADD CONSTRAINT "CommercialRuleSet_date_range_check"
	CHECK ("dateFrom" IS NULL OR "dateTo" IS NULL OR "dateFrom" <= "dateTo");

ALTER TABLE "CommercialRuleApplication"
	ADD CONSTRAINT "CommercialRuleApplication_date_range_check"
	CHECK ("startDate" IS NULL OR "endDate" IS NULL OR "startDate" <= "endDate");

ALTER TABLE "EffectiveRestriction"
	ADD CONSTRAINT "EffectiveRestriction_stay_range_check"
	CHECK ("minStay" IS NULL OR "maxStay" IS NULL OR "minStay" <= "maxStay"),
	ADD CONSTRAINT "EffectiveRestriction_lead_range_check"
	CHECK ("minLeadTime" IS NULL OR "maxLeadTime" IS NULL OR "minLeadTime" <= "maxLeadTime");

ALTER TABLE "TaxFeeDefinition"
	ADD CONSTRAINT "TaxFeeDefinition_kind_check"
	CHECK ("kind" IN ('tax', 'fee')),
	ADD CONSTRAINT "TaxFeeDefinition_calculation_check"
	CHECK ("calculationType" IN ('percentage', 'fixed')),
	ADD CONSTRAINT "TaxFeeDefinition_value_nonnegative_check"
	CHECK ("value" >= 0),
	ADD CONSTRAINT "TaxFeeDefinition_effective_range_check"
	CHECK ("effectiveFrom" IS NULL OR "effectiveTo" IS NULL OR "effectiveFrom" <= "effectiveTo");

-- A current fiscal version is an immutable release of the same definition.
-- The composite, deferred FK protects both facts: the referenced version exists
-- and it belongs to this definition. A new draft may legitimately have no pointer.
ALTER TABLE "TaxFeeDefinitionVersion"
	ADD CONSTRAINT "TaxFeeDefinitionVersion_definition_id_unique"
	UNIQUE ("taxFeeDefinitionId", "id");

ALTER TABLE "TaxFeeDefinition"
	ADD CONSTRAINT "TaxFeeDefinition_currentVersion_same_definition_fk"
	FOREIGN KEY ("id", "currentVersionId")
	REFERENCES "TaxFeeDefinitionVersion" ("taxFeeDefinitionId", "id")
	DEFERRABLE INITIALLY DEFERRED;

-- Fiscal versions are append-only evidence. Definitions can move their current
-- pointer, but a released snapshot is never rewritten or removed in place.
CREATE OR REPLACE FUNCTION fastt_prevent_tax_fee_definition_version_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	RAISE EXCEPTION 'TAX_FEE_DEFINITION_VERSION_IMMUTABLE';
END;
$$;

DROP TRIGGER IF EXISTS "trg_TaxFeeDefinitionVersion_immutable" ON "TaxFeeDefinitionVersion";
CREATE TRIGGER "trg_TaxFeeDefinitionVersion_immutable"
BEFORE UPDATE OR DELETE ON "TaxFeeDefinitionVersion"
FOR EACH ROW
EXECUTE FUNCTION fastt_prevent_tax_fee_definition_version_mutation();

-- A definition is not commercially published until it points at an immutable
-- version. This must be deferred because the release transaction inserts the
-- snapshot and advances the pointer before commit.
CREATE OR REPLACE FUNCTION fastt_validate_tax_fee_definition_publication()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NEW."editingState" = 'published' AND NEW."currentVersionId" IS NULL THEN
		RAISE EXCEPTION 'TAX_FEE_PUBLISHED_DEFINITION_REQUIRES_CURRENT_VERSION';
	END IF;
	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_TaxFeeDefinition_published_version_required" ON "TaxFeeDefinition";
CREATE CONSTRAINT TRIGGER "trg_TaxFeeDefinition_published_version_required"
AFTER INSERT OR UPDATE OF "editingState", "currentVersionId" ON "TaxFeeDefinition"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION fastt_validate_tax_fee_definition_publication();

CREATE UNIQUE INDEX IF NOT EXISTS "RatePlan_one_default_active_per_variant_idx"
	ON "RatePlan" ("variantId")
	WHERE "isDefault" = true AND "isActive" = true;

CREATE INDEX IF NOT EXISTS "PolicyAssignment_active_resolution_range_idx"
	ON "PolicyAssignment" ("scope", "scopeId", "category", "channel", "effectiveFrom", "effectiveTo")
	WHERE "isActive" = true;

CREATE INDEX IF NOT EXISTS "SearchUnitView_available_search_idx"
	ON "SearchUnitView" ("productId", "date", "occupancyKey", "pricePerNight")
	WHERE "isAvailable" = true;

CREATE INDEX IF NOT EXISTS "ProviderVerification_providerId_created_idx"
	ON "ProviderVerification" ("providerId", "createdAt", "id");

CREATE INDEX IF NOT EXISTS "ProviderInvitation_providerId_created_idx"
	ON "ProviderInvitation" ("providerId", "createdAt", "id");

CREATE INDEX IF NOT EXISTS "RatePlanOccupancyPolicy_ratePlan_current_idx"
	ON "RatePlanOccupancyPolicy" ("ratePlanId", "effectiveFrom", "id", "effectiveTo");

CREATE INDEX IF NOT EXISTS "EffectivePricing_ratePlan_occupancy_date_idx"
	ON "EffectivePricing" ("ratePlanId", "occupancyKey", "date", "computedAt");

CREATE INDEX IF NOT EXISTS "TaxFeeDefinition_provider_status_priority_idx"
	ON "TaxFeeDefinition" ("providerId", "status", "priority");

CREATE INDEX IF NOT EXISTS "TaxFeeDefinition_provider_code_status_idx"
	ON "TaxFeeDefinition" ("providerId", "code", "status");

CREATE INDEX IF NOT EXISTS "TaxFeeAssignment_scope_active_channel_idx"
	ON "TaxFeeAssignment" ("scope", "scopeId", "status", "channel");

CREATE INDEX IF NOT EXISTS "TaxFeeAssignment_definition_scope_active_idx"
	ON "TaxFeeAssignment" ("taxFeeDefinitionId", "scope", "scopeId", "status", "channel");

DROP TRIGGER IF EXISTS "trg_PolicyAssignment_category_match_insert" ON "PolicyAssignment";
CREATE TRIGGER "trg_PolicyAssignment_category_match_insert"
BEFORE INSERT ON "PolicyAssignment"
FOR EACH ROW
EXECUTE FUNCTION fastt_require_policy_assignment_category_match();

DROP TRIGGER IF EXISTS "trg_PolicyAssignment_category_match_update" ON "PolicyAssignment";
CREATE TRIGGER "trg_PolicyAssignment_category_match_update"
BEFORE UPDATE OF "policyGroupId", "category" ON "PolicyAssignment"
FOR EACH ROW
EXECUTE FUNCTION fastt_require_policy_assignment_category_match();

DROP TRIGGER IF EXISTS "trg_PolicyGroup_category_drift_update" ON "PolicyGroup";
CREATE TRIGGER "trg_PolicyGroup_category_drift_update"
BEFORE UPDATE OF "category" ON "PolicyGroup"
FOR EACH ROW
EXECUTE FUNCTION fastt_prevent_policy_group_category_drift();

DROP TRIGGER IF EXISTS "trg_PolicyAssignment_overlap_insert" ON "PolicyAssignment";
CREATE TRIGGER "trg_PolicyAssignment_overlap_insert"
BEFORE INSERT ON "PolicyAssignment"
FOR EACH ROW
EXECUTE FUNCTION fastt_prevent_policy_assignment_overlap();

DROP TRIGGER IF EXISTS "trg_PolicyAssignment_overlap_update" ON "PolicyAssignment";
CREATE TRIGGER "trg_PolicyAssignment_overlap_update"
BEFORE UPDATE OF "scope", "productTargetId", "variantTargetId", "ratePlanTargetId", "category", "channel", "effectiveFrom", "effectiveTo", "isActive"
ON "PolicyAssignment"
FOR EACH ROW
EXECUTE FUNCTION fastt_prevent_policy_assignment_overlap();

DROP TRIGGER IF EXISTS "trg_Hold_positive_range" ON "Hold";
CREATE TRIGGER "trg_Hold_positive_range"
BEFORE INSERT OR UPDATE OF "checkIn", "checkOut"
ON "Hold"
FOR EACH ROW
EXECUTE FUNCTION fastt_assert_positive_stay_range();

DROP TRIGGER IF EXISTS "trg_BookingLineItem_positive_range" ON "BookingLineItem";
CREATE TRIGGER "trg_BookingLineItem_positive_range"
BEFORE INSERT OR UPDATE OF "checkIn", "checkOut"
ON "BookingLineItem"
FOR EACH ROW
EXECUTE FUNCTION fastt_assert_positive_stay_range();

DROP TRIGGER IF EXISTS "trg_Booking_positive_range" ON "Booking";
CREATE TRIGGER "trg_Booking_positive_range"
BEFORE INSERT OR UPDATE OF "checkInDate", "checkOutDate"
ON "Booking"
FOR EACH ROW
EXECUTE FUNCTION fastt_assert_positive_booking_range();

DROP TRIGGER IF EXISTS "trg_ProductContent_publication_boundary" ON "ProductContent";
CREATE TRIGGER "trg_ProductContent_publication_boundary"
BEFORE INSERT OR UPDATE OF "productId", "dataClass" ON "ProductContent"
FOR EACH ROW
EXECUTE FUNCTION fastt_enforce_marketplace_publication_boundary();

DROP TRIGGER IF EXISTS "trg_Product_publication_boundary" ON "Product";
CREATE TRIGGER "trg_Product_publication_boundary"
BEFORE INSERT OR UPDATE OF "publicationState", "providerId", "dataClass" ON "Product"
FOR EACH ROW
EXECUTE FUNCTION fastt_enforce_marketplace_publication_boundary();

DROP TRIGGER IF EXISTS "trg_Provider_publication_boundary" ON "Provider";
CREATE TRIGGER "trg_Provider_publication_boundary"
BEFORE UPDATE OF "accountPurpose", "dataClassification" ON "Provider"
FOR EACH ROW
EXECUTE FUNCTION fastt_enforce_marketplace_publication_boundary();

DROP TRIGGER IF EXISTS "trg_GeoPlace_derive_canonical_path" ON "GeoPlace";
CREATE TRIGGER "trg_GeoPlace_derive_canonical_path"
BEFORE INSERT OR UPDATE OF "slug", "parentId", "canonicalPath" ON "GeoPlace"
FOR EACH ROW
EXECUTE FUNCTION fastt_derive_geo_place_canonical_path();

DROP TRIGGER IF EXISTS "trg_GeoPlace_propagate_canonical_path" ON "GeoPlace";
CREATE TRIGGER "trg_GeoPlace_propagate_canonical_path"
AFTER UPDATE ON "GeoPlace"
FOR EACH ROW
WHEN (OLD."canonicalPath" IS DISTINCT FROM NEW."canonicalPath")
EXECUTE FUNCTION fastt_propagate_geo_place_canonical_path();
-- Category slugs are scoped by vertical. Category links must stay in the
-- same vertical as the product, even when data is written outside the API.
CREATE OR REPLACE FUNCTION fastt_validate_product_category_vertical()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
	product_vertical text;
	category_vertical text;
BEGIN
	SELECT lower(trim(product."productType")), lower(trim(category.vertical))
	INTO product_vertical, category_vertical
	FROM "Product" product
	JOIN "ProductCategory" category ON category.id = NEW."categoryId"
	WHERE product.id = NEW."productId";

	IF product_vertical IS NULL OR category_vertical IS NULL THEN
		RAISE EXCEPTION 'PRODUCT_CATEGORY_LINK_REFERENCES_MISSING_RESOURCE';
	END IF;

	IF product_vertical <> category_vertical THEN
		RAISE EXCEPTION 'PRODUCT_CATEGORY_VERTICAL_MISMATCH: product %, category %',
			product_vertical, category_vertical;
	END IF;

	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_ProductCategoryLink_vertical_match" ON "ProductCategoryLink";
CREATE TRIGGER "trg_ProductCategoryLink_vertical_match"
BEFORE INSERT OR UPDATE OF "productId", "categoryId" ON "ProductCategoryLink"
FOR EACH ROW
EXECUTE FUNCTION fastt_validate_product_category_vertical();

CREATE OR REPLACE FUNCTION fastt_house_rule_variant_belongs_to_product()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NEW."scope" = 'variant' THEN
		IF NOT EXISTS (
			SELECT 1
			FROM "Variant"
			WHERE "Variant"."id" = NEW."scopeId"
				AND "Variant"."productId" = NEW."productId"
				AND "Variant"."kind" = 'hotel_room'
		) THEN
			RAISE EXCEPTION 'HOUSE_RULE_VARIANT_SCOPE_MISMATCH';
		END IF;
	END IF;
	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_HouseRule_variant_product" ON "HouseRule";
CREATE TRIGGER "trg_HouseRule_variant_product"
BEFORE INSERT OR UPDATE OF "scope", "scopeId", "productId" ON "HouseRule"
FOR EACH ROW
EXECUTE FUNCTION fastt_house_rule_variant_belongs_to_product();

-- Catalog media has typed ownership. A stored asset can belong to one catalog
-- gallery only; location content may still reference it independently as a hero.
CREATE OR REPLACE FUNCTION fastt_prevent_catalog_image_owner_overlap()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF TG_TABLE_NAME = 'ProductImage' AND EXISTS (
		SELECT 1 FROM "VariantImage" WHERE "imageId" = NEW."imageId"
	) THEN
		RAISE EXCEPTION 'CATALOG_IMAGE_ALREADY_LINKED_TO_VARIANT';
	END IF;

	IF TG_TABLE_NAME = 'VariantImage' AND EXISTS (
		SELECT 1 FROM "ProductImage" WHERE "imageId" = NEW."imageId"
	) THEN
		RAISE EXCEPTION 'CATALOG_IMAGE_ALREADY_LINKED_TO_PRODUCT';
	END IF;

	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_ProductImage_single_catalog_owner" ON "ProductImage";
CREATE TRIGGER "trg_ProductImage_single_catalog_owner"
BEFORE INSERT OR UPDATE OF "imageId" ON "ProductImage"
FOR EACH ROW
EXECUTE FUNCTION fastt_prevent_catalog_image_owner_overlap();

-- Integration mappings are polymorphic for connector interoperability, but
-- their local identity must still use Fastt's canonical vocabulary and belong
-- to the same provider. This closes the gap left by a generic localEntityId.
CREATE OR REPLACE FUNCTION fastt_validate_provider_integration_mapping_local_entity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF (NEW."mappingType" = 'property' AND NEW."localEntityType" = 'product') THEN
		IF NOT EXISTS (
			SELECT 1 FROM "Product"
			WHERE "id" = NEW."localEntityId" AND "providerId" = NEW."providerId"
		) THEN RAISE EXCEPTION 'INTEGRATION_MAPPING_LOCAL_ENTITY_NOT_OWNED'; END IF;
	ELSIF (NEW."mappingType" = 'room_type' AND NEW."localEntityType" = 'variant') THEN
		IF NOT EXISTS (
			SELECT 1 FROM "Variant" variant
			JOIN "Product" product ON product."id" = variant."productId"
			WHERE variant."id" = NEW."localEntityId" AND product."providerId" = NEW."providerId"
		) THEN RAISE EXCEPTION 'INTEGRATION_MAPPING_LOCAL_ENTITY_NOT_OWNED'; END IF;
	ELSIF (NEW."mappingType" = 'rate_plan' AND NEW."localEntityType" = 'rate_plan') THEN
		IF NOT EXISTS (
			SELECT 1 FROM "RatePlan" rate_plan
			JOIN "Variant" variant ON variant."id" = rate_plan."variantId"
			JOIN "Product" product ON product."id" = variant."productId"
			WHERE rate_plan."id" = NEW."localEntityId" AND product."providerId" = NEW."providerId"
		) THEN RAISE EXCEPTION 'INTEGRATION_MAPPING_LOCAL_ENTITY_NOT_OWNED'; END IF;
	ELSIF (NEW."mappingType" = 'tax' AND NEW."localEntityType" = 'tax') THEN
		IF NOT EXISTS (
			SELECT 1 FROM "TaxFeeDefinition"
			WHERE "id" = NEW."localEntityId" AND "providerId" = NEW."providerId"
		) THEN RAISE EXCEPTION 'INTEGRATION_MAPPING_LOCAL_ENTITY_NOT_OWNED'; END IF;
	ELSIF (NEW."mappingType" = 'calendar' AND NEW."localEntityType" = 'calendar') THEN
		IF NOT EXISTS (
			SELECT 1 FROM "ProviderExternalCalendar"
			WHERE "id" = NEW."localEntityId" AND "providerId" = NEW."providerId"
		) THEN RAISE EXCEPTION 'INTEGRATION_MAPPING_LOCAL_ENTITY_NOT_OWNED'; END IF;
	ELSIF (NEW."mappingType" = 'account' AND NEW."localEntityType" = 'provider') THEN
		IF NEW."localEntityId" <> NEW."providerId" THEN
			RAISE EXCEPTION 'INTEGRATION_MAPPING_LOCAL_ENTITY_NOT_OWNED';
		END IF;
	ELSE
		RAISE EXCEPTION 'INTEGRATION_MAPPING_LOCAL_ENTITY_TYPE_INVALID';
	END IF;
	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_ProviderIntegrationMapping_local_entity" ON "ProviderIntegrationMapping";
CREATE TRIGGER "trg_ProviderIntegrationMapping_local_entity"
BEFORE INSERT OR UPDATE OF "providerId", "mappingType", "localEntityType", "localEntityId"
ON "ProviderIntegrationMapping"
FOR EACH ROW
EXECUTE FUNCTION fastt_validate_provider_integration_mapping_local_entity();

-- A certification fixture is evidence for an isolated provider. The direct FK
-- prevents orphan products; this trigger also prevents cross-provider or
-- commercial products from being used as certification inventory.
CREATE OR REPLACE FUNCTION fastt_validate_provider_integration_certification_fixture()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM "Provider"
		WHERE "id" = NEW."providerId" AND "accountPurpose" = 'integration_certification'
	) THEN RAISE EXCEPTION 'INTEGRATION_CERTIFICATION_PROVIDER_INVALID'; END IF;
	IF NEW."fixtureProductId" IS NOT NULL AND NOT EXISTS (
		SELECT 1 FROM "Product"
		WHERE "id" = NEW."fixtureProductId"
			AND "providerId" = NEW."providerId"
			AND "dataClass" = 'fixture'
	) THEN RAISE EXCEPTION 'INTEGRATION_CERTIFICATION_FIXTURE_PRODUCT_INVALID'; END IF;
	RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fastt_prevent_certification_fixture_product_drift()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM "ProviderIntegrationCertification"
		WHERE "fixtureProductId" = NEW."id"
			AND ("providerId" IS DISTINCT FROM NEW."providerId" OR NEW."dataClass" <> 'fixture')
	) THEN RAISE EXCEPTION 'INTEGRATION_CERTIFICATION_FIXTURE_PRODUCT_DRIFT'; END IF;
	RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION fastt_prevent_certification_provider_purpose_drift()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NEW."accountPurpose" <> 'integration_certification' AND EXISTS (
		SELECT 1 FROM "ProviderIntegrationCertification" WHERE "providerId" = NEW."id"
	) THEN RAISE EXCEPTION 'INTEGRATION_CERTIFICATION_PROVIDER_PURPOSE_DRIFT'; END IF;
	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_ProviderIntegrationCertification_fixture" ON "ProviderIntegrationCertification";
CREATE TRIGGER "trg_ProviderIntegrationCertification_fixture"
BEFORE INSERT OR UPDATE OF "providerId", "fixtureProductId"
ON "ProviderIntegrationCertification"
FOR EACH ROW
EXECUTE FUNCTION fastt_validate_provider_integration_certification_fixture();

DROP TRIGGER IF EXISTS "trg_Product_certification_fixture_drift" ON "Product";
CREATE TRIGGER "trg_Product_certification_fixture_drift"
BEFORE UPDATE OF "providerId", "dataClass" ON "Product"
FOR EACH ROW
EXECUTE FUNCTION fastt_prevent_certification_fixture_product_drift();

DROP TRIGGER IF EXISTS "trg_Provider_certification_fixture_drift" ON "Provider";
CREATE TRIGGER "trg_Provider_certification_fixture_drift"
BEFORE UPDATE OF "accountPurpose" ON "Provider"
FOR EACH ROW
EXECUTE FUNCTION fastt_prevent_certification_provider_purpose_drift();

DROP TRIGGER IF EXISTS "trg_VariantImage_single_catalog_owner" ON "VariantImage";
CREATE TRIGGER "trg_VariantImage_single_catalog_owner"
BEFORE INSERT OR UPDATE OF "imageId" ON "VariantImage"
FOR EACH ROW
EXECUTE FUNCTION fastt_prevent_catalog_image_owner_overlap();

ALTER TABLE "HouseRule"
	DROP CONSTRAINT IF EXISTS "HouseRule_scope_check",
	DROP CONSTRAINT IF EXISTS "HouseRule_scope_shape_check",
	DROP CONSTRAINT IF EXISTS "HouseRule_variant_type_check";

ALTER TABLE "HouseRule"
	ADD CONSTRAINT "HouseRule_scope_check"
	CHECK ("scope" IN ('product', 'variant')),
	ADD CONSTRAINT "HouseRule_scope_shape_check"
	CHECK (
		("scope" = 'product' AND "scopeId" IS NULL)
		OR ("scope" = 'variant' AND "scopeId" IS NOT NULL)
	),
	ADD CONSTRAINT "HouseRule_variant_type_check"
	CHECK (
		"scope" = 'product'
		OR "type" IN ('Pets', 'Smoking', 'Access', 'Safety', 'ExtraBeds')
	);

-- A bulk command is the audit-grade intent accepted from the administrator.
-- Workers may update lifecycle/progress fields only; changing the command
-- would make retries non-reproducible and invalidate the payload hash.
CREATE OR REPLACE FUNCTION fastt_prevent_pricing_bulk_command_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
	IF NEW."providerId" IS DISTINCT FROM OLD."providerId"
		OR NEW."requestedByUserId" IS DISTINCT FROM OLD."requestedByUserId"
		OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
		OR NEW."payloadHash" IS DISTINCT FROM OLD."payloadHash"
		OR NEW."operationType" IS DISTINCT FROM OLD."operationType"
		OR NEW."commandJson" IS DISTINCT FROM OLD."commandJson" THEN
		RAISE EXCEPTION 'PRICING_BULK_OPERATION_COMMAND_IMMUTABLE';
	END IF;
	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "trg_PricingBulkOperationJob_command_immutable" ON "PricingBulkOperationJob";
CREATE TRIGGER "trg_PricingBulkOperationJob_command_immutable"
BEFORE UPDATE ON "PricingBulkOperationJob"
FOR EACH ROW
EXECUTE FUNCTION fastt_prevent_pricing_bulk_command_mutation();

-- Provider preparation sessions: product-scoped resume with v2 writer fence.
CREATE OR REPLACE FUNCTION fastt_validate_preparation_session() RETURNS trigger AS $$
BEGIN
 IF current_setting('fastt.preparation_write_version', true) IS DISTINCT FROM '2' OR NEW."writeVersion" <> 2 THEN RAISE EXCEPTION 'preparation_session_client_upgrade_required' USING ERRCODE = '23514'; END IF;
 IF TG_OP = 'UPDATE' AND (OLD."providerId", OLD."userId", OLD."productId", OLD."playbookId")
   IS DISTINCT FROM (NEW."providerId", NEW."userId", NEW."productId", NEW."playbookId") THEN
  RAISE EXCEPTION 'preparation_session_identity_immutable' USING ERRCODE = '23514';
 END IF;
 IF NEW."productId" IS NULL OR NOT EXISTS (
  SELECT 1 FROM "Product" p WHERE p.id = NEW."productId" AND p."providerId" = NEW."providerId"
   AND ((lower(p."productType") = 'tour' AND NEW.vertical = 'tour' AND NEW."playbookId" IN ('launch-tour', 'complete-to-publish'))
     OR (lower(p."productType") IN ('hotel','whole_home') AND NEW.vertical = 'hotel' AND NEW."playbookId" IN ('launch','complete-to-publish')))
 ) THEN RAISE EXCEPTION 'preparation_session_product_invalid' USING ERRCODE = '23514'; END IF;
 IF NEW."variantId" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "Variant" v WHERE v.id = NEW."variantId" AND v."productId" = NEW."productId"
 ) THEN RAISE EXCEPTION 'preparation_session_variant_invalid' USING ERRCODE = '23514'; END IF;
 IF NEW."ratePlanId" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "RatePlan" r WHERE r.id = NEW."ratePlanId" AND r."variantId" = NEW."variantId"
 ) THEN RAISE EXCEPTION 'preparation_session_rate_invalid' USING ERRCODE = '23514'; END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS fastt_preparation_session_context ON "ProviderPreparationSession";
CREATE TRIGGER fastt_preparation_session_context BEFORE INSERT OR UPDATE ON "ProviderPreparationSession"
 FOR EACH ROW EXECUTE FUNCTION fastt_validate_preparation_session();

-- Independent option assistants preserve existing preparation session keys.
CREATE OR REPLACE FUNCTION fastt_validate_option_preparation_session() RETURNS trigger AS $$
BEGIN
 IF current_setting('fastt.preparation_write_version', true) IS DISTINCT FROM '2' OR NEW."writeVersion" <> 2 THEN RAISE EXCEPTION 'preparation_session_client_upgrade_required' USING ERRCODE = '23514'; END IF;
 IF TG_OP = 'UPDATE' AND (OLD."providerId", OLD."userId", OLD."productId", OLD."playbookId")
   IS DISTINCT FROM (NEW."providerId", NEW."userId", NEW."productId", NEW."playbookId") THEN
  RAISE EXCEPTION 'preparation_session_identity_immutable' USING ERRCODE = '23514';
 END IF;
 IF NEW."productId" IS NULL OR NOT EXISTS (
  SELECT 1 FROM "Product" p WHERE p.id = NEW."productId" AND p."providerId" = NEW."providerId"
   AND ((lower(p."productType") = 'tour' AND NEW.vertical = 'tour' AND NEW."playbookId" = 'add-tour-option')
     OR (lower(p."productType") IN ('hotel','whole_home') AND NEW.vertical = 'hotel' AND NEW."playbookId" IN ('launch','complete-to-publish')))
 ) THEN RAISE EXCEPTION 'preparation_session_product_invalid' USING ERRCODE = '23514'; END IF;
 IF NEW."variantId" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "Variant" v WHERE v.id = NEW."variantId" AND v."productId" = NEW."productId"
 ) THEN RAISE EXCEPTION 'preparation_session_variant_invalid' USING ERRCODE = '23514'; END IF;
 IF NEW."ratePlanId" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "RatePlan" r WHERE r.id = NEW."ratePlanId" AND r."variantId" = NEW."variantId"
 ) THEN RAISE EXCEPTION 'preparation_session_rate_invalid' USING ERRCODE = '23514'; END IF;
 IF TG_OP = 'UPDATE' AND OLD."variantId" IS NOT NULL AND OLD."variantId" IS DISTINCT FROM NEW."variantId" THEN RAISE EXCEPTION 'option_session_option_immutable' USING ERRCODE = '23514'; END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS fastt_option_preparation_session_context ON "ProviderOptionPreparationSession";
CREATE TRIGGER fastt_option_preparation_session_context BEFORE INSERT OR UPDATE ON "ProviderOptionPreparationSession"
 FOR EACH ROW EXECUTE FUNCTION fastt_validate_option_preparation_session();

CREATE OR REPLACE FUNCTION fastt_validate_schedule_creation_intent() RETURNS trigger AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND OLD."creationIntent" IS NOT NULL THEN
  IF OLD."creationIntent"->>'sourceVariantId' IS DISTINCT FROM NEW."creationIntent"->>'sourceVariantId'
    OR OLD."creationIntent"->>'mode' IS DISTINCT FROM NEW."creationIntent"->>'mode'
    OR (OLD."variantId" IS NOT NULL AND OLD."creationIntent" IS DISTINCT FROM NEW."creationIntent") THEN
   RAISE EXCEPTION 'schedule_creation_intent_immutable' USING ERRCODE = '23514';
  END IF;
 END IF;
 IF NEW."creationIntent" IS NOT NULL THEN
  IF NEW."creationIntent"->>'mode' IS DISTINCT FROM 'schedule' OR NOT EXISTS (
   SELECT 1 FROM "Variant" v JOIN "Product" p ON p.id = v."productId"
   WHERE v.id = NEW."creationIntent"->>'sourceVariantId' AND p.id = NEW."productId"
     AND p."providerId" = NEW."providerId" AND v.kind = 'tour_slot' AND lower(p."productType") = 'tour'
  ) THEN RAISE EXCEPTION 'schedule_creation_source_invalid' USING ERRCODE = '23514'; END IF;
  IF NEW."creationIntent"->>'sourceRatePlanId' IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM "RatePlan" r WHERE r.id = NEW."creationIntent"->>'sourceRatePlanId'
    AND r."variantId" = NEW."creationIntent"->>'sourceVariantId'
  ) THEN RAISE EXCEPTION 'schedule_creation_rate_invalid' USING ERRCODE = '23514'; END IF;
 END IF;
 RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS fastt_schedule_creation_intent ON "ProviderOptionPreparationSession";
CREATE TRIGGER fastt_schedule_creation_intent BEFORE INSERT OR UPDATE ON "ProviderOptionPreparationSession"
 FOR EACH ROW EXECUTE FUNCTION fastt_validate_schedule_creation_intent();

CREATE OR REPLACE FUNCTION fastt_option_entry_intent_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW."entryIntent" IS DISTINCT FROM OLD."entryIntent" THEN RAISE EXCEPTION 'option_entry_intent_immutable'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS "ProviderOptionPreparationSession_entry_intent_guard" ON "ProviderOptionPreparationSession";
CREATE TRIGGER "ProviderOptionPreparationSession_entry_intent_guard" BEFORE UPDATE ON "ProviderOptionPreparationSession" FOR EACH ROW EXECUTE FUNCTION fastt_option_entry_intent_guard();

-- Experience classification contracts.
CREATE OR REPLACE FUNCTION fastt_guard_experience_contract() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW."formatContractVersion" <> 1 THEN
    RAISE EXCEPTION 'experience_legacy_contract_insert_forbidden';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."formatContractVersion" < OLD."formatContractVersion" THEN
    RAISE EXCEPTION 'experience_contract_downgrade_forbidden';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS "trg_Tour_experience_contract" ON "Tour";
CREATE TRIGGER "trg_Tour_experience_contract" BEFORE INSERT OR UPDATE ON "Tour"
  FOR EACH ROW EXECUTE FUNCTION fastt_guard_experience_contract();

-- Format-specific policies are a new versioned contract, never an edit of a signed tuple.
CREATE OR REPLACE FUNCTION fastt_guard_experience_policy_context() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE entry jsonb;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."status" IN ('published', 'retired') AND NEW."contextJson" IS DISTINCT FROM OLD."contextJson" THEN
    RAISE EXCEPTION 'approved_policy_context_immutable';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" IN ('published', 'retired') AND NEW."status" NOT IN ('published', 'retired') THEN
    RAISE EXCEPTION 'approved_policy_status_downgrade_forbidden';
  END IF;
  IF NEW."contextJson" ? 'experienceFormats' AND COALESCE(NEW."contextJson"->>'contextVersion', '') NOT IN ('2', '3') THEN
    RAISE EXCEPTION 'experience_policy_context_version_required';
  END IF;
  IF NEW."contextJson" ? 'contextVersion' THEN
    IF (NEW."contextJson"->>'contextVersion') IS NULL OR (NEW."contextJson"->>'contextVersion') NOT IN ('1', '2', '3') THEN
      RAISE EXCEPTION 'experience_policy_context_version_invalid';
    END IF;
  ELSIF NEW."contextJson" ? 'experienceFormats' THEN
    RAISE EXCEPTION 'experience_policy_context_version_required';
  END IF;
  IF NEW."contextJson"->>'contextVersion' IN ('2', '3') THEN
    IF jsonb_typeof(NEW."contextJson"->'experienceFormats') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'experience_policy_formats_missing';
    END IF;
    IF jsonb_array_length(NEW."contextJson"->'experienceFormats') = 0 THEN
      RAISE EXCEPTION 'experience_policy_formats_missing';
    END IF;
    FOR entry IN SELECT * FROM jsonb_array_elements(NEW."contextJson"->'experienceFormats') LOOP
      IF entry NOT IN ('"guided_tour"'::jsonb, '"workshop"'::jsonb, '"class"'::jsonb, '"tasting"'::jsonb) THEN
        RAISE EXCEPTION 'experience_policy_format_invalid';
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS "trg_CompliancePolicyVersion_experience_context" ON "CompliancePolicyVersion";
CREATE TRIGGER "trg_CompliancePolicyVersion_experience_context" BEFORE INSERT OR UPDATE OF "contextJson", "status" ON "CompliancePolicyVersion"
  FOR EACH ROW EXECUTE FUNCTION fastt_guard_experience_policy_context();

CREATE OR REPLACE FUNCTION fastt_guard_activity_taxonomy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent "ProductCategory";
BEGIN
 -- Serialize taxonomy mutations; the hierarchy is exactly family -> activity.
 PERFORM pg_advisory_xact_lock(73421012);
 IF NEW."classificationKind" = 'activity' THEN
  SELECT * INTO parent FROM "ProductCategory" WHERE id = NEW."parentCategoryId" FOR SHARE;
  IF parent.id IS NULL OR parent."classificationKind" <> 'family' OR parent.vertical <> NEW.vertical OR parent."dataClass" <> NEW."dataClass" THEN
   RAISE EXCEPTION 'activity_parent_invalid';
  END IF;
 END IF;
 IF TG_OP = 'UPDATE' AND (NEW."classificationKind", NEW.vertical, NEW."parentCategoryId", NEW."dataClass") IS DISTINCT FROM (OLD."classificationKind", OLD.vertical, OLD."parentCategoryId", OLD."dataClass") THEN
  IF EXISTS (SELECT 1 FROM "ProductCategory" WHERE "parentCategoryId" = OLD.id) OR EXISTS (SELECT 1 FROM "Tour" WHERE "primaryActivityCategoryId" = OLD.id) OR EXISTS (SELECT 1 FROM "ProductCategoryLink" WHERE "categoryId" = OLD.id) THEN
   RAISE EXCEPTION 'referenced_taxonomy_structure_immutable';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER "trg_ProductCategory_activity_taxonomy" BEFORE INSERT OR UPDATE ON "ProductCategory" FOR EACH ROW EXECUTE FUNCTION fastt_guard_activity_taxonomy();

CREATE OR REPLACE FUNCTION fastt_guard_activity_selection() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE activity "ProductCategory";
BEGIN
 IF TG_OP = 'INSERT' AND NEW."activityContractVersion" <> 1 THEN RAISE EXCEPTION 'activity_legacy_insert_forbidden'; END IF;
 IF TG_OP = 'UPDATE' AND NEW."activityContractVersion" < OLD."activityContractVersion" THEN RAISE EXCEPTION 'activity_contract_downgrade_forbidden'; END IF;
 IF NEW."primaryActivityCategoryId" IS NOT NULL THEN
  SELECT * INTO activity FROM "ProductCategory" WHERE id = NEW."primaryActivityCategoryId" FOR SHARE;
  IF activity.id IS NULL OR activity."classificationKind" <> 'activity' OR activity.vertical <> 'tour' OR activity."dataClass" <> 'production' THEN RAISE EXCEPTION 'primary_activity_invalid'; END IF;
  IF NOT activity."isActive" AND (TG_OP = 'INSERT' OR NEW."primaryActivityCategoryId" IS DISTINCT FROM OLD."primaryActivityCategoryId") THEN RAISE EXCEPTION 'primary_activity_inactive'; END IF;
 END IF;
 IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1 THEN
  NEW."classificationRevision" := OLD."classificationRevision" + 1;
 ELSIF TG_OP = 'UPDATE' THEN
  NEW."classificationRevision" := OLD."classificationRevision" + CASE WHEN (NEW."primaryActivityCategoryId",NEW."experienceFormat",NEW."activityContractVersion") IS DISTINCT FROM (OLD."primaryActivityCategoryId",OLD."experienceFormat",OLD."activityContractVersion") THEN 1 ELSE 0 END;
 ELSE NEW."classificationRevision" := 0;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER "trg_Tour_activity_selection" BEFORE INSERT OR UPDATE ON "Tour" FOR EACH ROW EXECUTE FUNCTION fastt_guard_activity_selection();
CREATE OR REPLACE FUNCTION fastt_guard_additional_theme() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."assignmentKind" = 'additional_theme' AND NOT EXISTS (SELECT 1 FROM "ProductCategory" WHERE id = NEW."categoryId" AND "classificationKind" = 'family' AND vertical = 'tour' AND "dataClass" = 'production' AND "isActive") THEN RAISE EXCEPTION 'additional_theme_invalid'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER "trg_ProductCategoryLink_additional_theme" BEFORE INSERT OR UPDATE ON "ProductCategoryLink" FOR EACH ROW EXECUTE FUNCTION fastt_guard_additional_theme();

-- Theme changes participate in the same revision as format and primary activity.
CREATE OR REPLACE FUNCTION fastt_revise_experience_themes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND (NEW."assignmentKind", NEW."categoryId", NEW."productId") IS NOT DISTINCT FROM (OLD."assignmentKind", OLD."categoryId", OLD."productId") THEN RETURN NEW; END IF;
 IF TG_OP <> 'INSERT' AND OLD."assignmentKind" = 'additional_theme' THEN
  UPDATE "Tour" SET "classificationRevision" = "classificationRevision" + 1 WHERE "productId" = OLD."productId";
 END IF;
 IF TG_OP <> 'DELETE' AND NEW."assignmentKind" = 'additional_theme' AND (TG_OP <> 'UPDATE' OR OLD."assignmentKind" <> 'additional_theme' OR OLD."productId" <> NEW."productId") THEN
  UPDATE "Tour" SET "classificationRevision" = "classificationRevision" + 1 WHERE "productId" = NEW."productId";
 END IF;
 RETURN COALESCE(NEW, OLD);
END $$;
CREATE OR REPLACE TRIGGER "trg_ProductCategoryLink_theme_revision" AFTER INSERT OR UPDATE OR DELETE ON "ProductCategoryLink" FOR EACH ROW EXECUTE FUNCTION fastt_revise_experience_themes();

-- Expand first; deploy the compatible client before the separate enforcement migration.
ALTER TABLE "ProductCategory" ADD COLUMN IF NOT EXISTS "allowedAdditionalThemeIds" text[] NOT NULL DEFAULT '{}';
ALTER TABLE "ProductCategory" ADD COLUMN IF NOT EXISTS "themeCompatibilityRevision" integer NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION fastt_guard_theme_compatibility() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE family "ProductCategory";
BEGIN
 PERFORM pg_advisory_xact_lock(73421012);
 IF TG_OP = 'DELETE' THEN
  IF EXISTS (SELECT 1 FROM "ProductCategory" WHERE OLD.id = ANY("allowedAdditionalThemeIds")) THEN RAISE EXCEPTION 'theme_family_referenced'; END IF;
  RETURN OLD;
 END IF;
 IF NEW."themeCompatibilityRevision" < 0 OR array_position(NEW."allowedAdditionalThemeIds",NULL) IS NOT NULL OR cardinality(NEW."allowedAdditionalThemeIds") > 8 OR cardinality(NEW."allowedAdditionalThemeIds") <> (SELECT count(DISTINCT id) FROM unnest(NEW."allowedAdditionalThemeIds") id) THEN RAISE EXCEPTION 'theme_compatibility_invalid'; END IF;
 IF cardinality(NEW."allowedAdditionalThemeIds") > 0 AND NEW."classificationKind" <> 'activity' THEN RAISE EXCEPTION 'theme_compatibility_activity_required'; END IF;
 FOR family IN SELECT * FROM "ProductCategory" WHERE id = ANY(NEW."allowedAdditionalThemeIds") FOR SHARE LOOP
  IF family."classificationKind" <> 'family' OR family.vertical <> NEW.vertical OR family."dataClass" <> NEW."dataClass" OR family.id = NEW."parentCategoryId" THEN RAISE EXCEPTION 'theme_compatibility_family_invalid'; END IF;
 END LOOP;
 IF (SELECT count(*) FROM "ProductCategory" WHERE id = ANY(NEW."allowedAdditionalThemeIds")) <> cardinality(NEW."allowedAdditionalThemeIds") THEN RAISE EXCEPTION 'theme_compatibility_missing_family'; END IF;
 IF TG_OP = 'UPDATE' THEN
  IF (NEW."classificationKind",NEW.vertical,NEW."dataClass") IS DISTINCT FROM (OLD."classificationKind",OLD.vertical,OLD."dataClass") AND EXISTS (SELECT 1 FROM "ProductCategory" WHERE OLD.id = ANY("allowedAdditionalThemeIds")) THEN RAISE EXCEPTION 'theme_family_structure_referenced'; END IF;
  NEW."themeCompatibilityRevision" := OLD."themeCompatibilityRevision" + CASE WHEN (NEW."allowedAdditionalThemeIds",NEW."isActive",NEW."parentCategoryId") IS DISTINCT FROM (OLD."allowedAdditionalThemeIds",OLD."isActive",OLD."parentCategoryId") THEN 1 ELSE 0 END;
 ELSE NEW."themeCompatibilityRevision" := 0; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER "trg_ProductCategory_theme_compatibility" BEFORE INSERT OR UPDATE OR DELETE ON "ProductCategory" FOR EACH ROW EXECUTE FUNCTION fastt_guard_theme_compatibility();
CREATE OR REPLACE FUNCTION protect_commercial_agreement_template() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'commercial_template_history_required';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."key" IS DISTINCT FROM OLD."key"
    OR NEW."version" IS DISTINCT FROM OLD."version"
    OR NEW."createdByUserId" IS DISTINCT FROM OLD."createdByUserId"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR NEW."revision" <> OLD."revision" + 1 THEN
    RAISE EXCEPTION 'commercial_template_revision_conflict';
  END IF;
  IF OLD."status" = 'retired' OR (OLD."status" = 'published' AND (
    NEW."status" <> 'retired' OR (NEW."payloadJson" - 'status') IS DISTINCT FROM (OLD."payloadJson" - 'status')
  )) THEN
    RAISE EXCEPTION 'commercial_template_immutable';
  END IF;
  IF OLD."status" = 'draft' AND NEW."status" = 'retired' THEN
    RAISE EXCEPTION 'commercial_template_invalid_transition';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "CommercialAgreementTemplate_immutable" BEFORE UPDATE OR DELETE ON "CommercialAgreementTemplate"
  FOR EACH ROW EXECUTE FUNCTION protect_commercial_agreement_template();
ALTER TABLE "CommercialAgreementTemplate" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CommercialAgreementTemplate" FROM PUBLIC;

CREATE OR REPLACE FUNCTION protect_commercial_signer_authorization() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'signer_authorization_history_required'; END IF;
 IF OLD."revokedAt" IS NOT NULL OR NEW."revokedAt" IS NULL OR NEW."revokedByUserId" IS NULL
   OR (to_jsonb(NEW) - 'revokedAt' - 'revokedByUserId') IS DISTINCT FROM (to_jsonb(OLD) - 'revokedAt' - 'revokedByUserId')
 THEN RAISE EXCEPTION 'signer_authorization_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "CommercialAgreementSignerAuthorization_immutable" BEFORE UPDATE OR DELETE ON "CommercialAgreementSignerAuthorization"
 FOR EACH ROW EXECUTE FUNCTION protect_commercial_signer_authorization();
ALTER TABLE "CommercialAgreementSignerAuthorization" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CommercialAgreementSignerAuthorization" FROM PUBLIC;
CREATE OR REPLACE FUNCTION protect_standard_agreement_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD."termsJson"->'standardSource' IS NOT NULL AND (
   NEW."termsJson" IS DISTINCT FROM OLD."termsJson" OR NEW."termsHash" IS DISTINCT FROM OLD."termsHash"
   OR NEW."authorizedSignerUserId" IS DISTINCT FROM OLD."authorizedSignerUserId"
   OR NEW."representationReference" IS DISTINCT FROM OLD."representationReference"
 ) THEN RAISE EXCEPTION 'standard_agreement_snapshot_immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER "ProviderCommercialAgreement_standard_snapshot" BEFORE UPDATE ON "ProviderCommercialAgreement"
 FOR EACH ROW EXECUTE FUNCTION protect_standard_agreement_snapshot();

CREATE OR REPLACE FUNCTION protect_agreement_template_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'agreement_template_approval_immutable'; END $$;
CREATE TRIGGER "CommercialAgreementTemplateApproval_immutable" BEFORE UPDATE OR DELETE ON "CommercialAgreementTemplateApproval"
 FOR EACH ROW EXECUTE FUNCTION protect_agreement_template_approval();
ALTER TABLE "CommercialAgreementTemplateApproval" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "CommercialAgreementTemplateApproval" FROM PUBLIC;

-- Support triage and inventory incidents are written only by the application runtime.
ALTER TABLE "ProviderSupportTriage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderSupportTriageEvent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ProviderSupportTriage", "ProviderSupportTriageEvent", "TourInventoryIncident" FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL ON "ProviderSupportTriage", "ProviderSupportTriageEvent", "TourInventoryIncident" FROM %I',
        role_name
      );
    END IF;
  END LOOP;
END $$;

-- Narrow, descriptive relationships; selection remains explicit, never automatic.

-- Apply only after the application serving compatibility-filtered forms is deployed.
CREATE OR REPLACE FUNCTION fastt_guard_additional_theme() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE activity "ProductCategory";
BEGIN
 IF TG_OP = 'UPDATE' AND (NEW."assignmentKind",NEW."categoryId",NEW."productId") IS NOT DISTINCT FROM (OLD."assignmentKind",OLD."categoryId",OLD."productId") THEN RETURN NEW; END IF;
 IF NEW."assignmentKind" = 'additional_theme' THEN
  SELECT a.* INTO activity FROM "Tour" t JOIN "ProductCategory" a ON a.id=t."primaryActivityCategoryId" WHERE t."productId"=NEW."productId" FOR SHARE OF a;
  IF activity.id IS NULL OR NOT activity."isActive" OR NEW."categoryId" = activity."parentCategoryId" OR NOT (NEW."categoryId" = ANY(activity."allowedAdditionalThemeIds")) OR NOT EXISTS (SELECT 1 FROM "ProductCategory" WHERE id=NEW."categoryId" AND "classificationKind"='family' AND vertical=activity.vertical AND "dataClass"=activity."dataClass" AND "isActive") THEN RAISE EXCEPTION 'additional_theme_incompatible'; END IF;
 END IF;
 RETURN NEW;
END $$;

ALTER TABLE "TourServiceEvent" ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION fastt_preserve_tour_service_event() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'tour_service_event_immutable';
END $$;
CREATE TRIGGER "TourServiceEvent_preserve" BEFORE UPDATE OR DELETE ON "TourServiceEvent"
FOR EACH ROW EXECUTE FUNCTION fastt_preserve_tour_service_event();
REVOKE ALL ON "TourServiceEvent" FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  IF EXISTS (SELECT FROM pg_roles WHERE rolname=role_name) THEN
   EXECUTE format('REVOKE ALL ON "TourServiceEvent" FROM %I',role_name);
  END IF;
 END LOOP;
END $$;
