CREATE OR REPLACE FUNCTION fastt_prevent_catalog_assignment_owner_drift()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE old_provider_id text; new_provider_id text;
BEGIN
	IF TG_TABLE_NAME = 'Product' THEN
		IF NEW."providerId" IS DISTINCT FROM OLD."providerId" THEN
			RAISE EXCEPTION 'PRODUCT_PROVIDER_IDENTITY_IMMUTABLE';
		END IF;
	ELSIF TG_TABLE_NAME = 'Variant' THEN
		IF NEW."productId" IS NOT DISTINCT FROM OLD."productId" THEN RETURN NEW; END IF;
		SELECT p."providerId" INTO old_provider_id FROM "Product" p WHERE p."id" = OLD."productId";
		SELECT p."providerId" INTO new_provider_id FROM "Product" p WHERE p."id" = NEW."productId";
		IF old_provider_id IS DISTINCT FROM new_provider_id THEN RAISE EXCEPTION 'VARIANT_CROSS_PROVIDER_MOVE_BLOCKED'; END IF;
	ELSIF TG_TABLE_NAME = 'RatePlan' THEN
		IF NEW."variantId" IS NOT DISTINCT FROM OLD."variantId" THEN RETURN NEW; END IF;
		SELECT p."providerId" INTO old_provider_id FROM "Variant" v JOIN "Product" p ON p."id" = v."productId" WHERE v."id" = OLD."variantId";
		SELECT p."providerId" INTO new_provider_id FROM "Variant" v JOIN "Product" p ON p."id" = v."productId" WHERE v."id" = NEW."variantId";
		IF old_provider_id IS DISTINCT FROM new_provider_id THEN RAISE EXCEPTION 'RATE_PLAN_CROSS_PROVIDER_MOVE_BLOCKED'; END IF;
	END IF;
	RETURN NEW;
END;
$$;
