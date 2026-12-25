import {
	boolean,
	check,
	date as pgDate,
	index,
	integer,
	jsonb,
	numeric,
	pgTableCreator,
	primaryKey,
	real,
	text,
	timestamp,
	unique,
	uniqueIndex,
} from "drizzle-orm/pg-core"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"

const pgTable = pgTableCreator((name) => name)

const pk = (name = "id") => text(name).primaryKey()
const txt = (name: string) => text(name).notNull()
const txtOpt = (name: string) => text(name)
const int = (name: string) => integer(name).notNull()
const intOpt = (name: string) => integer(name)
const intDefault = (name: string, value: number) => integer(name).default(value).notNull()
const boolDefault = (name: string, value: boolean) => boolean(name).default(value).notNull()
const boolOpt = (name: string) => boolean(name)
const amount = (name: string) =>
	numeric(name, { precision: 14, scale: 2, mode: "number" }).notNull()
const amountOpt = (name: string) => numeric(name, { precision: 14, scale: 2, mode: "number" })
const ratioOpt = (name: string) => numeric(name, { precision: 7, scale: 4, mode: "number" })
const day = (name: string) => pgDate(name).notNull()
const dayOpt = (name: string) => pgDate(name)
const ts = (name: string) => timestamp(name, { withTimezone: true })
const tsReq = (name: string) => timestamp(name, { withTimezone: true }).notNull()
const now = (name: string) => timestamp(name, { withTimezone: true }).defaultNow().notNull()

export const Provider = pgTable(
	"Provider",
	{
		id: pk(),
		legalName: txtOpt("legalName"),
		displayName: txtOpt("displayName"),
		status: txtOpt("status"),
		/** Separates real commercial tenants from deliberately non-commercial QA tenants. */
		accountPurpose: text("accountPurpose").default("commercial").notNull(),
		/** Dataset ownership, independent from the tenant's commercial integration purpose. */
		dataClassification: text("dataClassification").default("production").notNull(),
		createdAt: ts("createdAt"),
	},
	(table) => [
		check(
			"Provider_accountPurpose_check",
			sql`${table.accountPurpose} IN ('commercial', 'internal_qa', 'integration_certification')`
		),
		check(
			"Provider_dataClassification_check",
			sql`${table.dataClassification} IN ('production', 'demo', 'fixture')`
		),
		index("Provider_dataClassification_idx").on(table.dataClassification),
	]
)

/** Declared economic holder; a manager may operate the account for this holder. */
export const ProviderHolderProfile = pgTable(
	"ProviderHolderProfile",
	{
		providerId: txt("providerId")
			.primaryKey()
			.references(() => Provider.id, { onDelete: "cascade" }),
		holderType: txt("holderType"),
		holderCountry: txt("holderCountry"),
		legalFormCode: txtOpt("legalFormCode"),
		taxResidenceCountry: txtOpt("taxResidenceCountry"),
		payoutCountry: txtOpt("payoutCountry"),
		collectionModel: text("collectionModel").default("undecided").notNull(),
		declarationStatus: text("declarationStatus").default("declared").notNull(),
		declaredByUserId: txtOpt("declaredByUserId"),
		declaredAt: now("declaredAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		check(
			"ProviderHolderProfile_holderType_check",
			sql`${table.holderType} IN ('persona_natural', 'entidad')`
		),
		check("ProviderHolderProfile_holderCountry_check", sql`${table.holderCountry} ~ '^[A-Z]{2}$'`),
		check(
			"ProviderHolderProfile_legalFormCountry_check",
			sql`${table.legalFormCode} IS NULL OR split_part(${table.legalFormCode}, ':', 1) = ${table.holderCountry}`
		),
		check(
			"ProviderHolderProfile_taxResidenceCountry_check",
			sql`${table.taxResidenceCountry} IS NULL OR ${table.taxResidenceCountry} ~ '^[A-Z]{2}$'`
		),
		check(
			"ProviderHolderProfile_payoutCountry_check",
			sql`${table.payoutCountry} IS NULL OR ${table.payoutCountry} ~ '^[A-Z]{2}$'`
		),
		check(
			"ProviderHolderProfile_collectionModel_check",
			sql`${table.collectionModel} IN ('undecided', 'property_collect', 'platform_collect')`
		),
		check(
			"ProviderHolderProfile_declarationStatus_check",
			sql`${table.declarationStatus} IN ('declared', 'in_review', 'verified', 'changes_requested')`
		),
	]
)

/**
 * Commercial lines enrolled on the account. A row stays when its products are
 * removed: originProductId is cleared, and the compliance enrollment remains.
 */
export const ProviderCommercialLine = pgTable(
	"ProviderCommercialLine",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id, { onDelete: "cascade" }),
		line: txt("line"),
		businessKinds: text("businessKinds").array().default([]).notNull(),
		businessKindsUpdatedAt: ts("businessKindsUpdatedAt"),
		source: txt("source"),
		/** Declared per business line; never inferred from another line or legacy account state. */
		collectionModel: text("collectionModel").default("undecided").notNull(),
		collectionDeclaredByUserId: txtOpt("collectionDeclaredByUserId").references(
			(): AnyPgColumn => User.id,
			{ onDelete: "set null" }
		),
		collectionDeclaredAt: ts("collectionDeclaredAt"),
		agreementPreparationEnabledAt: ts("agreementPreparationEnabledAt"),
		agreementPreparationEnabledByUserId: txtOpt("agreementPreparationEnabledByUserId").references(
			(): AnyPgColumn => User.id,
			{ onDelete: "set null" }
		),
		originProductId: txtOpt("originProductId").references((): AnyPgColumn => Product.id, {
			onDelete: "set null",
		}),
		enrolledByUserId: txtOpt("enrolledByUserId").references((): AnyPgColumn => User.id, {
			onDelete: "set null",
		}),
		enrolledAt: now("enrolledAt"),
	},
	(table) => [
		check(
			"ProviderCommercialLine_businessKinds_check",
			sql`cardinality(${table.businessKinds}) <= 10 AND ${table.businessKinds} <@ ARRAY['operator','creative_studio','school','food_business','producer','cultural_center','wellness_studio','sports_operator','science_center','other']::text[] AND array_position(${table.businessKinds}, NULL) IS NULL`
		),
		uniqueIndex("ProviderCommercialLine_provider_line_unique").on(table.providerId, table.line),
		index("ProviderCommercialLine_provider_idx").on(table.providerId),
		check("ProviderCommercialLine_line_check", sql`${table.line} IN ('lodging', 'tour')`),
		check(
			"ProviderCommercialLine_source_check",
			sql`${table.source} IN ('onboarding', 'product', 'admin')`
		),
		check(
			"ProviderCommercialLine_collectionModel_check",
			sql`${table.collectionModel} IN ('undecided', 'property_collect', 'platform_collect')`
		),
	]
)

/** Reusable commercial terms; not a provider offer or evidence of consent. */
export const CommercialAgreementTemplate = pgTable(
	"CommercialAgreementTemplate",
	{
		id: pk(),
		key: txt("key"),
		version: int("version"),
		revision: intDefault("revision", 1),
		status: text("status").default("draft").notNull(),
		payloadJson: jsonb("payloadJson").notNull(),
		createdByUserId: txt("createdByUserId").references((): AnyPgColumn => User.id),
		updatedByUserId: txt("updatedByUserId").references((): AnyPgColumn => User.id),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("CommercialAgreementTemplate_version_unique").on(table.key, table.version),
		index("CommercialAgreementTemplate_status_idx").on(table.status),
		check(
			"CommercialAgreementTemplate_version_check",
			sql`${table.version} > 0 AND ${table.revision} > 0`
		),
		check(
			"CommercialAgreementTemplate_status_check",
			sql`${table.status} IN ('draft','published','retired')`
		),
		check(
			"CommercialAgreementTemplate_payload_check",
			sql`COALESCE(jsonb_typeof(${table.payloadJson}) = 'object' AND ${table.payloadJson}->>'key' = ${table.key} AND (${table.payloadJson}->>'version')::integer = ${table.version} AND ${table.payloadJson}->>'status' = ${table.status}, false)`
		),
	]
)

export const CommercialAgreementTemplateApproval = pgTable(
	"CommercialAgreementTemplateApproval",
	{
		id: pk(),
		templateId: txt("templateId").references(() => CommercialAgreementTemplate.id),
		revision: int("revision"),
		area: txt("area"),
		payloadHash: txt("payloadHash"),
		actorUserId: txt("actorUserId").references((): AnyPgColumn => User.id),
		reference: txt("reference"),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("CommercialAgreementTemplateApproval_area_unique").on(
			table.templateId,
			table.revision,
			table.area
		),
		check(
			"CommercialAgreementTemplateApproval_area_check",
			sql`${table.area} IN ('policy','finance','tour_operations')`
		),
		check("CommercialAgreementTemplateApproval_revision_check", sql`${table.revision} > 0`),
	]
)

/** One row per provider/line proposal version; offered terms and acceptances are immutable. */
export const ProviderCommercialAgreement = pgTable(
	"ProviderCommercialAgreement",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id, { onDelete: "restrict" }),
		line: text("line").default("tour").notNull(),
		version: int("version"),
		status: text("status").default("requested").notNull(),
		termsJson: jsonb("termsJson"),
		termsHash: txtOpt("termsHash"),
		/** Reviewed mandate names the only account user allowed to accept this version. */
		authorizedSignerUserId: txtOpt("authorizedSignerUserId").references((): AnyPgColumn => User.id),
		representationReference: txtOpt("representationReference"),
		requestedByUserId: txt("requestedByUserId").references((): AnyPgColumn => User.id),
		offeredByUserId: txtOpt("offeredByUserId").references((): AnyPgColumn => User.id),
		offeredAt: ts("offeredAt"),
		acceptedByUserId: txtOpt("acceptedByUserId").references((): AnyPgColumn => User.id),
		acceptedAt: ts("acceptedAt"),
		acceptanceHash: txtOpt("acceptanceHash"),
		caseId: txtOpt("caseId").references((): AnyPgColumn => ComplianceCase.id),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("ProviderCommercialAgreement_version_unique").on(
			table.providerId,
			table.line,
			table.version
		),
		uniqueIndex("ProviderCommercialAgreement_pending_unique")
			.on(table.providerId, table.line)
			.where(sql`${table.status} IN ('requested','offered')`),
		index("ProviderCommercialAgreement_provider_idx").on(
			table.providerId,
			table.line,
			table.status
		),
		check("ProviderCommercialAgreement_line_check", sql`${table.line} = 'tour'`),
		check(
			"ProviderCommercialAgreement_status_check",
			sql`${table.status} IN ('requested','offered','accepted','withdrawn')`
		),
		check("ProviderCommercialAgreement_version_check", sql`${table.version} > 0`),
		check(
			"ProviderCommercialAgreement_offer_check",
			sql`${table.status} NOT IN ('offered','accepted') OR (${table.termsJson} IS NOT NULL AND ${table.termsHash} IS NOT NULL AND ${table.authorizedSignerUserId} IS NOT NULL AND ${table.representationReference} IS NOT NULL AND ${table.offeredAt} IS NOT NULL AND ${table.offeredByUserId} IS NOT NULL)`
		),
		check(
			"ProviderCommercialAgreement_acceptance_check",
			sql`${table.status} <> 'accepted' OR (${table.acceptedAt} IS NOT NULL AND ${table.acceptedByUserId} IS NOT NULL AND ${table.acceptedByUserId} = ${table.authorizedSignerUserId} AND ${table.acceptanceHash} IS NOT NULL AND ${table.acceptanceHash} = ${table.termsHash})`
		),
	]
)

/** Provider-initiated support stays separate from compliance decisions and their reconciler. */
export const CommercialAgreementSignerAuthorization = pgTable(
	"CommercialAgreementSignerAuthorization",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		signerUserId: txt("signerUserId").references((): AnyPgColumn => User.id),
		documentId: txt("documentId").references((): AnyPgColumn => ProviderDocument.id),
		documentHash: txt("documentHash"),
		kind: txt("kind"),
		reviewedByUserId: txt("reviewedByUserId").references((): AnyPgColumn => User.id),
		reviewReference: txt("reviewReference"),
		validUntil: tsReq("validUntil"),
		createdAt: now("createdAt"),
		revokedAt: ts("revokedAt"),
		revokedByUserId: txtOpt("revokedByUserId").references((): AnyPgColumn => User.id),
	},
	(table) => [
		index("CommercialAgreementSignerAuthorization_provider_idx").on(
			table.providerId,
			table.signerUserId
		),
		check(
			"CommercialAgreementSignerAuthorization_kind_check",
			sql`${table.kind} IN ('personal_holder','entity_representative')`
		),
		check(
			"CommercialAgreementSignerAuthorization_validity_check",
			sql`${table.validUntil} > ${table.createdAt}`
		),
		check(
			"CommercialAgreementSignerAuthorization_revocation_check",
			sql`(${table.revokedAt} IS NULL) = (${table.revokedByUserId} IS NULL)`
		),
	]
)

export const ProviderSupportRequest = pgTable(
	"ProviderSupportRequest",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		createdByUserId: txt("createdByUserId").references((): AnyPgColumn => User.id),
		topic: txt("topic"),
		line: txt("line"),
		status: text("status").default("open").notNull(),
		requestKey: txt("requestKey"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
		resolvedAt: ts("resolvedAt"),
	},
	(table) => [
		uniqueIndex("ProviderSupportRequest_provider_key_unique").on(
			table.providerId,
			table.requestKey
		),
		index("ProviderSupportRequest_provider_updated_idx").on(table.providerId, table.updatedAt),
		index("ProviderSupportRequest_status_updated_idx").on(table.status, table.updatedAt),
		check(
			"ProviderSupportRequest_topic_check",
			sql`${table.topic} IN ('historical_tour_collection', 'verification', 'payments', 'other')`
		),
		check(
			"ProviderSupportRequest_line_check",
			sql`${table.line} IN ('tour', 'lodging', 'account')`
		),
		check(
			"ProviderSupportRequest_status_check",
			sql`${table.status} IN ('open', 'waiting_provider', 'resolved')`
		),
	]
)

export const ProviderSupportTriage = pgTable(
	"ProviderSupportTriage",
	{
		requestId: text("requestId")
			.primaryKey()
			.references(() => ProviderSupportRequest.id),
		priority: text("priority").notNull().default("normal"),
		assigneeUserId: txtOpt("assigneeUserId").references((): AnyPgColumn => User.id),
		bookingId: txtOpt("bookingId").references((): AnyPgColumn => Booking.id),
		revision: intDefault("revision", 0),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		check(
			"ProviderSupportTriage_priority_check",
			sql`${table.priority} IN ('normal', 'high', 'urgent')`
		),
		check("ProviderSupportTriage_revision_check", sql`${table.revision} >= 0`),
		index("ProviderSupportTriage_assignee_priority_idx").on(table.assigneeUserId, table.priority),
	]
)

export const ProviderSupportTriageEvent = pgTable(
	"ProviderSupportTriageEvent",
	{
		id: pk(),
		requestId: txt("requestId").references(() => ProviderSupportRequest.id),
		actorUserId: txt("actorUserId").references((): AnyPgColumn => User.id),
		requestKey: txt("requestKey"),
		command: jsonb("command").notNull(),
		before: jsonb("before").notNull(),
		after: jsonb("after").notNull(),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("ProviderSupportTriageEvent_request_key_unique").on(
			table.requestId,
			table.requestKey
		),
	]
)

export const ProviderSupportMessage = pgTable(
	"ProviderSupportMessage",
	{
		id: pk(),
		requestId: txt("requestId").references(() => ProviderSupportRequest.id),
		authorUserId: txt("authorUserId").references((): AnyPgColumn => User.id),
		authorRole: txt("authorRole"),
		body: txt("body"),
		requestKey: txt("requestKey"),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("ProviderSupportMessage_request_key_unique").on(table.requestId, table.requestKey),
		index("ProviderSupportMessage_request_created_idx").on(table.requestId, table.createdAt),
		check(
			"ProviderSupportMessage_authorRole_check",
			sql`${table.authorRole} IN ('provider', 'internal')`
		),
	]
)

/**
 * Canonical geographic catalog for marketplace discovery.
 */
export const GeoPlace = pgTable(
	"GeoPlace",
	{
		id: pk(),
		canonicalName: txt("canonicalName"),
		normalizedName: txt("normalizedName"),
		/** Segment unique only among siblings; no longer a global place identity. */
		slug: txt("slug"),
		/** Stable public path built from the active geographic hierarchy. */
		canonicalPath: txt("canonicalPath"),
		placeType: txt("placeType"),
		countryCode: txt("countryCode"),
		parentId: txtOpt("parentId").references((): AnyPgColumn => GeoPlace.id),
		mergedIntoId: txtOpt("mergedIntoId").references((): AnyPgColumn => GeoPlace.id),
		centroidLat: real("centroidLat"),
		centroidLng: real("centroidLng"),
		boundingBoxJson: jsonb("boundingBoxJson"),
		timezone: txtOpt("timezone"),
		status: text("status").default("active").notNull(),
		source: text("source").default("manual").notNull(),
		sourceRef: txtOpt("sourceRef"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		unique("GeoPlace_country_parent_type_normalized_unique")
			.on(table.countryCode, table.parentId, table.placeType, table.normalizedName)
			.nullsNotDistinct(),
		uniqueIndex("GeoPlace_canonicalPath_unique").on(table.canonicalPath),
		unique("GeoPlace_parent_slug_unique").on(table.parentId, table.slug).nullsNotDistinct(),
		index("GeoPlace_parent_type_status_idx").on(table.parentId, table.placeType, table.status),
		index("GeoPlace_country_type_status_idx").on(table.countryCode, table.placeType, table.status),
		index("GeoPlace_mergedIntoId_idx").on(table.mergedIntoId),
		check(
			"GeoPlace_placeType_check",
			sql`${table.placeType} IN ('country', 'admin_area_1', 'admin_area_2', 'city', 'locality', 'neighborhood', 'poi', 'natural_area')`
		),
		check("GeoPlace_countryCode_check", sql`${table.countryCode} ~ '^[A-Z]{2}$'`),
		check(
			"GeoPlace_canonicalPath_format_check",
			sql`${table.canonicalPath} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*(?:/[a-z0-9]+(?:-[a-z0-9]+)*)*$'`
		),
		check("GeoPlace_status_check", sql`${table.status} IN ('active', 'hidden', 'merged')`),
		check(
			"GeoPlace_coordinates_check",
			sql`(${table.centroidLat} IS NULL AND ${table.centroidLng} IS NULL) OR (${table.centroidLat} BETWEEN -90 AND 90 AND ${table.centroidLng} BETWEEN -180 AND 180)`
		),
		check(
			"GeoPlace_parent_not_self_check",
			sql`${table.parentId} IS NULL OR ${table.parentId} <> ${table.id}`
		),
		check(
			"GeoPlace_merge_not_self_check",
			sql`${table.mergedIntoId} IS NULL OR ${table.mergedIntoId} <> ${table.id}`
		),
	]
)

/** Materialized transitive hierarchy; phase 3 owns its backfill and maintenance. */
export const GeoPlaceClosure = pgTable(
	"GeoPlaceClosure",
	{
		ancestorId: txt("ancestorId").references(() => GeoPlace.id, { onDelete: "cascade" }),
		descendantId: txt("descendantId").references(() => GeoPlace.id, { onDelete: "cascade" }),
		depth: int("depth"),
		createdAt: now("createdAt"),
	},
	(table) => [
		primaryKey({ name: "GeoPlaceClosure_pkey", columns: [table.ancestorId, table.descendantId] }),
		index("GeoPlaceClosure_descendant_depth_idx").on(table.descendantId, table.depth),
		check("GeoPlaceClosure_depth_check", sql`${table.depth} >= 0`),
		check(
			"GeoPlaceClosure_self_depth_check",
			sql`(${table.ancestorId} = ${table.descendantId} AND ${table.depth} = 0) OR (${table.ancestorId} <> ${table.descendantId} AND ${table.depth} > 0)`
		),
	]
)

/** Localized and historical search names for a canonical geographic place. */
export const GeoPlaceAlias = pgTable(
	"GeoPlaceAlias",
	{
		id: pk(),
		placeId: txt("placeId").references(() => GeoPlace.id, { onDelete: "cascade" }),
		locale: text("locale").default("es").notNull(),
		alias: txt("alias"),
		normalizedAlias: txt("normalizedAlias"),
		aliasType: text("aliasType").default("alternate").notNull(),
		isPreferred: boolDefault("isPreferred", false),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("GeoPlaceAlias_place_locale_normalized_unique").on(
			table.placeId,
			table.locale,
			table.normalizedAlias
		),
		index("GeoPlaceAlias_normalized_locale_idx").on(table.normalizedAlias, table.locale),
		check(
			"GeoPlaceAlias_aliasType_check",
			sql`${table.aliasType} IN ('primary', 'alternate', 'historic', 'transliteration', 'search')`
		),
	]
)

/** Editorial presentation by locale, distinct from the geographic identity. */
export const GeoPlaceContent = pgTable(
	"GeoPlaceContent",
	{
		id: pk(),
		placeId: txt("placeId").references(() => GeoPlace.id, { onDelete: "cascade" }),
		locale: text("locale").default("es").notNull(),
		title: txtOpt("title"),
		summary: txtOpt("summary"),
		seoJson: jsonb("seoJson"),
		heroImageId: txtOpt("heroImageId").references(() => Image.id, { onDelete: "set null" }),
		publicationStatus: text("publicationStatus").default("draft").notNull(),
		featuredRank: intOpt("featuredRank"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("GeoPlaceContent_place_locale_unique").on(table.placeId, table.locale),
		index("GeoPlaceContent_status_rank_idx").on(table.publicationStatus, table.featuredRank),
		check(
			"GeoPlaceContent_publicationStatus_check",
			sql`${table.publicationStatus} IN ('draft', 'published', 'archived')`
		),
	]
)

/** Stable mappings to authoritative geocoders, suppliers and marketplace feeds. */
export const GeoPlaceExternalId = pgTable(
	"GeoPlaceExternalId",
	{
		id: pk(),
		placeId: txt("placeId").references(() => GeoPlace.id, { onDelete: "cascade" }),
		source: txt("source"),
		externalId: txt("externalId"),
		externalUrl: txtOpt("externalUrl"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("GeoPlaceExternalId_source_external_unique").on(table.source, table.externalId),
		uniqueIndex("GeoPlaceExternalId_place_source_external_unique").on(
			table.placeId,
			table.source,
			table.externalId
		),
		index("GeoPlaceExternalId_place_source_idx").on(table.placeId, table.source),
	]
)

export const RoomType = pgTable("RoomType", {
	id: pk(),
	name: txt("name"),
	maxOccupancy: intOpt("maxOccupancy"),
	description: txtOpt("description"),
})

export const AmenityRoom = pgTable("AmenityRoom", {
	id: pk(),
	name: txt("name"),
	category: txtOpt("category"),
})

export const Image = pgTable("Image", {
	id: pk(),
	objectKey: txt("objectKey"),
	url: txt("url"),
})

export const ImageUpload = pgTable(
	"ImageUpload",
	{
		id: pk(),
		imageId: txt("imageId").references(() => Image.id, { onDelete: "cascade" }),
		objectKey: txt("objectKey"),
		status: text("status").default("pending").notNull(),
		createdAt: now("createdAt"),
		completedAt: ts("completedAt"),
	},
	(table) => [index("ImageUpload_objectKey_status_idx").on(table.objectKey, table.status)]
)

export const User = pgTable(
	"User",
	{
		id: pk(),
		email: txt("email"),
		username: txtOpt("username"),
		passwordHash: txtOpt("passwordHash"),
		firstName: txtOpt("firstName"),
		lastName: txtOpt("lastName"),
		registrationDate: now("registrationDate"),
	},
	(table) => [
		uniqueIndex("User_email_unique").on(table.email),
		uniqueIndex("User_username_unique").on(table.username),
	]
)

/** Internal IAM: roles are data, never inferred solely from an email allowlist. */
export const InternalRole = pgTable(
	"InternalRole",
	{
		id: pk(),
		key: txt("key"),
		label: txt("label"),
		description: txtOpt("description"),
		isSystem: boolDefault("isSystem", true),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("InternalRole_key_unique").on(table.key),
		check("InternalRole_key_format_check", sql`${table.key} ~ '^[a-z][a-z0-9_.-]{2,95}$'`),
	]
)

export const InternalPermission = pgTable(
	"InternalPermission",
	{
		key: text("key").primaryKey(),
		label: txt("label"),
		description: txtOpt("description"),
		isSensitive: boolDefault("isSensitive", false),
		createdAt: now("createdAt"),
	},
	(table) => [
		check("InternalPermission_key_format_check", sql`${table.key} ~ '^[a-z][a-z0-9_.-]{2,127}$'`),
	]
)

export const InternalRolePermission = pgTable(
	"InternalRolePermission",
	{
		roleId: txt("roleId").references(() => InternalRole.id, { onDelete: "cascade" }),
		permissionKey: text("permissionKey")
			.notNull()
			.references(() => InternalPermission.key, {
				onDelete: "cascade",
			}),
		createdAt: now("createdAt"),
	},
	(table) => [primaryKey({ columns: [table.roleId, table.permissionKey] })]
)

export const InternalUserRole = pgTable(
	"InternalUserRole",
	{
		id: pk(),
		userId: txt("userId").references(() => User.id, { onDelete: "cascade" }),
		roleId: txt("roleId").references(() => InternalRole.id, { onDelete: "cascade" }),
		scopeType: text("scopeType").default("global").notNull(),
		scopeId: txtOpt("scopeId"),
		status: text("status").default("active").notNull(),
		expiresAt: ts("expiresAt"),
		grantedByUserId: txtOpt("grantedByUserId").references(() => User.id),
		revokedAt: ts("revokedAt"),
		revokedByUserId: txtOpt("revokedByUserId").references(() => User.id),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("InternalUserRole_user_status_idx").on(table.userId, table.status),
		index("InternalUserRole_role_status_idx").on(table.roleId, table.status),
		uniqueIndex("InternalUserRole_active_unique")
			.on(table.userId, table.roleId, table.scopeType, table.scopeId)
			.where(sql`${table.status} = 'active'`),
		check(
			"InternalUserRole_scope_shape_check",
			sql`(${table.scopeType} = 'global' AND ${table.scopeId} IS NULL) OR (${table.scopeType} <> 'global' AND ${table.scopeId} IS NOT NULL)`
		),
		check(
			"InternalUserRole_status_check",
			sql`${table.status} IN ('active', 'revoked', 'expired')`
		),
	]
)

/** Session assurance is written only after a verified MFA or reauthentication ceremony. */
export const InternalSecuritySession = pgTable(
	"InternalSecuritySession",
	{
		id: pk(),
		userId: txt("userId").references(() => User.id, { onDelete: "cascade" }),
		sessionFingerprint: txt("sessionFingerprint"),
		mfaVerifiedAt: ts("mfaVerifiedAt"),
		reauthenticatedAt: ts("reauthenticatedAt"),
		expiresAt: tsReq("expiresAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("InternalSecuritySession_fingerprint_unique").on(table.sessionFingerprint),
		index("InternalSecuritySession_user_expires_idx").on(table.userId, table.expiresAt),
	]
)

export const ProviderProfile = pgTable("ProviderProfile", {
	providerId: text("providerId")
		.primaryKey()
		.references(() => Provider.id),
	timezone: txt("timezone"),
	defaultCurrency: text("defaultCurrency").default("USD").notNull(),
	supportEmail: txtOpt("supportEmail"),
	supportPhone: txtOpt("supportPhone"),
	governanceUpdatedAt: ts("governanceUpdatedAt"),
})

export const DocumentDefinition = pgTable(
	"DocumentDefinition",
	{
		id: pk(),
		key: txt("key"),
		createdAt: now("createdAt"),
	},
	(table) => [uniqueIndex("DocumentDefinition_key_unique").on(table.key)]
)

export const DocumentDefinitionVersion = pgTable(
	"DocumentDefinitionVersion",
	{
		id: pk(),
		definitionId: txt("definitionId").references(() => DocumentDefinition.id, {
			onDelete: "restrict",
		}),
		version: int("version"),
		status: text("status").notNull().default("draft"),
		label: txt("label"),
		description: txt("description"),
		family: txt("family"),
		captureJson: jsonb("captureJson").notNull(),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("DocumentDefinitionVersion_definition_version_unique").on(
			table.definitionId,
			table.version
		),
		check("DocumentDefinitionVersion_version_check", sql`${table.version} > 0`),
		check(
			"DocumentDefinitionVersion_status_check",
			sql`${table.status} IN ('draft', 'published', 'retired')`
		),
		check(
			"DocumentDefinitionVersion_capture_check",
			sql`jsonb_typeof(${table.captureJson}) = 'object'`
		),
	]
)

export const ProviderDocument = pgTable(
	"ProviderDocument",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		type: txt("type"),
		definitionVersionId: txtOpt("definitionVersionId").references(
			() => DocumentDefinitionVersion.id,
			{ onDelete: "restrict" }
		),
		replacesDocumentId: text("replacesDocumentId").references(
			(): AnyPgColumn => ProviderDocument.id,
			{ onDelete: "restrict" }
		),
		status: text("status").default("pending").notNull(),
		fileUrl: txtOpt("fileUrl"),
		metadataJson: jsonb("metadataJson"),
		issuer: txtOpt("issuer"),
		issuedAt: ts("issuedAt"),
		expiresAt: ts("expiresAt"),
		subjectType: text("subjectType").default("provider").notNull(),
		subjectReference: txtOpt("subjectReference"),
		reviewNotes: txtOpt("reviewNotes"),
		reviewedAt: ts("reviewedAt"),
		reviewedBy: txtOpt("reviewedBy").references(() => User.id),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderDocument_providerId_type_idx").on(table.providerId, table.type),
		index("ProviderDocument_definitionVersion_idx").on(table.definitionVersionId),
		index("ProviderDocument_replacement_idx").on(table.replacesDocumentId),
		index("ProviderDocument_providerId_status_idx").on(table.providerId, table.status),
		index("ProviderDocument_provider_expiry_idx").on(table.providerId, table.expiresAt),
		check(
			"ProviderDocument_subjectType_check",
			sql`${table.subjectType} IN ('provider', 'legal_entity', 'person', 'resource', 'third_party')`
		),
	]
)

export const ProviderDocumentInspection = pgTable(
	"ProviderDocumentInspection",
	{
		id: pk(),
		documentId: txt("documentId").references(() => ProviderDocument.id),
		providerId: txt("providerId").references(() => Provider.id),
		processingState: text("processingState").default("queued").notNull(),
		sha256: txtOpt("sha256"),
		detectedMimeType: txtOpt("detectedMimeType"),
		byteSize: intOpt("byteSize"),
		structuralStatus: text("structuralStatus").default("pending").notNull(),
		malwareStatus: text("malwareStatus").default("pending").notNull(),
		malwareEngine: txtOpt("malwareEngine"),
		malwareDefinitionVersion: txtOpt("malwareDefinitionVersion"),
		ocrStatus: text("ocrStatus").default("pending").notNull(),
		ocrProvider: txtOpt("ocrProvider"),
		ocrLanguage: txtOpt("ocrLanguage"),
		ocrConfidence: ratioOpt("ocrConfidence"),
		extractionStatus: text("extractionStatus").default("pending").notNull(),
		extractedFieldsJson: jsonb("extractedFieldsJson"),
		tamperStatus: text("tamperStatus").default("pending").notNull(),
		tamperSignalsJson: jsonb("tamperSignalsJson"),
		qualitySignalsJson: jsonb("qualitySignalsJson"),
		errorCode: txtOpt("errorCode"),
		startedAt: ts("startedAt"),
		completedAt: ts("completedAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("ProviderDocumentInspection_document_unique").on(table.documentId),
		index("ProviderDocumentInspection_provider_state_idx").on(
			table.providerId,
			table.processingState
		),
		index("ProviderDocumentInspection_malware_tamper_idx").on(
			table.malwareStatus,
			table.tamperStatus
		),
	]
)

export const ProviderDocumentProcessingJob = pgTable(
	"ProviderDocumentProcessingJob",
	{
		id: pk(),
		documentId: txt("documentId").references(() => ProviderDocument.id),
		status: text("status").default("queued").notNull(),
		attempts: intDefault("attempts", 0),
		availableAt: now("availableAt"),
		lockedAt: ts("lockedAt"),
		lockedBy: txtOpt("lockedBy"),
		lastErrorCode: txtOpt("lastErrorCode"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("ProviderDocumentProcessingJob_document_unique").on(table.documentId),
		index("ProviderDocumentProcessingJob_claim_idx").on(
			table.status,
			table.availableAt,
			table.createdAt
		),
	]
)

export const ProviderTaxConfiguration = pgTable(
	"ProviderTaxConfiguration",
	{
		providerId: text("providerId")
			.primaryKey()
			.references(() => Provider.id),
		status: text("status").default("not_configured").notNull(),
		taxResidenceCountry: txtOpt("taxResidenceCountry"),
		businessRegistrationNumber: txtOpt("businessRegistrationNumber"),
		taxRegime: txtOpt("taxRegime"),
		invoicingMode: text("invoicingMode").default("platform_receipt").notNull(),
		metadataJson: jsonb("metadataJson"),
		updatedAt: now("updatedAt"),
		updatedBy: txtOpt("updatedBy").references(() => User.id),
	},
	(table) => [
		index("ProviderTaxConfiguration_status_idx").on(table.status),
		index("ProviderTaxConfiguration_taxResidenceCountry_idx").on(table.taxResidenceCountry),
	]
)

export const ProviderPaymentAccount = pgTable(
	"ProviderPaymentAccount",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		status: text("status").default("not_configured").notNull(),
		provider: txt("provider"),
		currency: txt("currency"),
		accountHolderName: txtOpt("accountHolderName"),
		bankName: txtOpt("bankName"),
		country: txtOpt("country"),
		routingOrSwift: txtOpt("routingOrSwift"),
		accountNumberLast4: txtOpt("accountNumberLast4"),
		accountReference: txtOpt("accountReference"),
		payoutSchedule: text("payoutSchedule").default("manual").notNull(),
		metadataJson: jsonb("metadataJson"),
		verifiedAt: ts("verifiedAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderPaymentAccount_providerId_status_idx").on(table.providerId, table.status),
		index("ProviderPaymentAccount_providerId_provider_idx").on(table.providerId, table.provider),
		index("ProviderPaymentAccount_country_idx").on(table.country),
		uniqueIndex("ProviderPaymentAccount_one_pending_per_provider")
			.on(table.providerId)
			.where(sql`${table.status} = 'pending'`),
	]
)

export const ProviderIntegrationConnection = pgTable(
	"ProviderIntegrationConnection",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		connectorKey: txt("connectorKey"),
		displayName: txtOpt("displayName"),
		isPrimary: boolDefault("isPrimary", false),
		/** Aggregate connector lifecycle; detail failures belong to feeds, runs or incidents. */
		status: text("status").default("not_configured").notNull(),
		mode: text("mode").default("sandbox").notNull(),
		scopesJson: jsonb("scopesJson"),
		/** Public HTTPS endpoint only. Authentication material lives in ProviderIntegrationCredential. */
		endpointUrl: txtOpt("endpointUrl"),
		vendorKey: txtOpt("vendorKey"),
		authType: txtOpt("authType"),
		externalPropertyId: txtOpt("externalPropertyId"),
		/** Smoke/preview cache only — not remote-entity SoT. See Phase 6 taxonomy. */
		catalogJson: jsonb("catalogJson"),
		/** Clock for catalogJson freshness (conceptual TTL); not a sync ledger. */
		lastCatalogSyncAt: ts("lastCatalogSyncAt"),
		lastSyncAt: ts("lastSyncAt"),
		lastSyncStatus: txtOpt("lastSyncStatus"),
		errorMessage: txtOpt("errorMessage"),
		syncEnabled: boolDefault("syncEnabled", false),
		syncIntervalMinutes: intDefault("syncIntervalMinutes", 1440),
		nextSyncAt: ts("nextSyncAt"),
		lastAutomaticSyncAt: ts("lastAutomaticSyncAt"),
		consecutiveFailures: intDefault("consecutiveFailures", 0),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderIntegrationConnection_provider_connector_idx").on(
			table.providerId,
			table.connectorKey
		),
		index("ProviderIntegrationConnection_providerId_status_idx").on(table.providerId, table.status),
		index("ProviderIntegrationConnection_provider_connector_primary_idx").on(
			table.providerId,
			table.connectorKey,
			table.isPrimary
		),
		index("ProviderIntegrationConnection_due_sync_idx")
			.on(table.syncEnabled, table.status, table.nextSyncAt)
			.where(sql`${table.syncEnabled} = true AND ${table.status} <> 'revoked'`),
		uniqueIndex("ProviderIntegrationConnection_one_primary_unique")
			.on(table.providerId, table.connectorKey)
			.where(sql`${table.isPrimary} = true`),
		check(
			"ProviderIntegrationConnection_status_check",
			sql`${table.status} IN ('not_configured', 'pending', 'connected', 'requires_attention', 'syncing', 'error', 'revoked')`
		),
		check(
			"ProviderIntegrationConnection_mode_check",
			sql`${table.mode} IN ('sandbox', 'production')`
		),
		check(
			"ProviderIntegrationConnection_endpoint_url_check",
			sql`${table.endpointUrl} IS NULL OR ${table.endpointUrl} ~ '^https://'`
		),
	]
)

export const ProviderIntegrationCredential = pgTable(
	"ProviderIntegrationCredential",
	{
		connectionId: text("connectionId")
			.primaryKey()
			.references(() => ProviderIntegrationConnection.id, { onDelete: "cascade" }),
		providerId: txt("providerId").references(() => Provider.id),
		authType: txt("authType"),
		encryptedJson: jsonb("encryptedJson").notNull(),
		scopesJson: jsonb("scopesJson"),
		tokenExpiresAt: ts("tokenExpiresAt"),
		refreshAfterAt: ts("refreshAfterAt"),
		lastRefreshedAt: ts("lastRefreshedAt"),
		revokedAt: ts("revokedAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderIntegrationCredential_provider_idx").on(table.providerId),
		index("ProviderIntegrationCredential_expiry_idx").on(table.providerId, table.tokenExpiresAt),
		check(
			"ProviderIntegrationCredential_auth_type_check",
			sql`${table.authType} IN ('api_key', 'oauth2', 'reference')`
		),
	]
)

export const ProviderIntegrationMapping = pgTable(
	"ProviderIntegrationMapping",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		connectionId: txt("connectionId").references(() => ProviderIntegrationConnection.id, {
			onDelete: "cascade",
		}),
		mappingType: txt("mappingType"),
		localEntityType: txt("localEntityType"),
		localEntityId: txt("localEntityId"),
		externalEntityType: txt("externalEntityType"),
		externalEntityId: txt("externalEntityId"),
		externalEntityName: txtOpt("externalEntityName"),
		direction: text("direction").default("bidirectional").notNull(),
		status: text("status").default("active").notNull(),
		metadataJson: jsonb("metadataJson"),
		lastVerifiedAt: ts("lastVerifiedAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("ProviderIntegrationMapping_connection_local_unique").on(
			table.connectionId,
			table.mappingType,
			table.localEntityId
		),
		uniqueIndex("ProviderIntegrationMapping_connection_external_unique").on(
			table.connectionId,
			table.mappingType,
			table.externalEntityId
		),
		index("ProviderIntegrationMapping_provider_status_idx").on(table.providerId, table.status),
		check(
			"ProviderIntegrationMapping_status_check",
			sql`${table.status} IN ('active', 'inactive')`
		),
		check(
			"ProviderIntegrationMapping_local_entity_type_check",
			sql`${table.localEntityType} IN ('provider', 'product', 'variant', 'rate_plan', 'tax', 'calendar')`
		),
		check(
			"ProviderIntegrationMapping_type_local_entity_pair_check",
			sql`(
				(${table.mappingType} = 'property' AND ${table.localEntityType} = 'product')
				OR (${table.mappingType} = 'room_type' AND ${table.localEntityType} = 'variant')
				OR (${table.mappingType} = 'rate_plan' AND ${table.localEntityType} = 'rate_plan')
				OR (${table.mappingType} = 'tax' AND ${table.localEntityType} = 'tax')
				OR (${table.mappingType} = 'account' AND ${table.localEntityType} = 'provider')
				OR (${table.mappingType} = 'calendar' AND ${table.localEntityType} = 'calendar')
			)`
		),
	]
)

/**
 * Explicit, expiring authorization to run a vendor certification through the real PMS pipeline.
 * It is not a substitute for provider KYC, fiscal approval, or commercial publication.
 */
export const ProviderIntegrationCertification = pgTable(
	"ProviderIntegrationCertification",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		connectionId: txt("connectionId").references(() => ProviderIntegrationConnection.id, {
			onDelete: "cascade",
		}),
		vendorKey: txt("vendorKey"),
		fixtureProductId: txtOpt("fixtureProductId").references(() => Product.id, {
			onDelete: "restrict",
		}),
		status: text("status").default("draft").notNull(),
		suiteVersion: txtOpt("suiteVersion"),
		createdBy: txtOpt("createdBy").references(() => User.id, { onDelete: "set null" }),
		activatedBy: txtOpt("activatedBy").references(() => User.id, { onDelete: "set null" }),
		startedAt: ts("startedAt"),
		completedAt: ts("completedAt"),
		expiresAt: ts("expiresAt"),
		evidenceManifestJson: jsonb("evidenceManifestJson"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderIntegrationCertification_provider_status_idx").on(
			table.providerId,
			table.status
		),
		index("ProviderIntegrationCertification_connection_status_idx").on(
			table.connectionId,
			table.status
		),
		index("ProviderIntegrationCertification_fixture_product_idx").on(table.fixtureProductId),
		uniqueIndex("ProviderIntegrationCertification_one_active_connection_unique")
			.on(table.connectionId)
			.where(
				sql`${table.status} IN ('draft', 'prepared', 'ready', 'running', 'requires_attention')`
			),
		check(
			"ProviderIntegrationCertification_status_check",
			sql`${table.status} IN ('draft', 'prepared', 'ready', 'running', 'requires_attention', 'completed', 'expired', 'revoked')`
		),
	]
)

export const ProviderIntegrationSyncRun = pgTable(
	"ProviderIntegrationSyncRun",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		connectionId: txt("connectionId").references(() => ProviderIntegrationConnection.id, {
			onDelete: "cascade",
		}),
		/** Nullable because commercial runs are not certification evidence. */
		certificationId: txtOpt("certificationId").references(
			() => ProviderIntegrationCertification.id,
			{ onDelete: "set null" }
		),
		connectorKey: txt("connectorKey"),
		operation: txt("operation"),
		trigger: text("trigger").default("manual").notNull(),
		/** Immutable execution outcome after the run finishes. */
		status: text("status").default("running").notNull(),
		idempotencyKey: txtOpt("idempotencyKey"),
		readCount: intDefault("readCount", 0),
		changedCount: intDefault("changedCount", 0),
		skippedCount: intDefault("skippedCount", 0),
		failedCount: intDefault("failedCount", 0),
		cursor: txtOpt("cursor"),
		errorCode: txtOpt("errorCode"),
		errorMessage: txtOpt("errorMessage"),
		summaryJson: jsonb("summaryJson"),
		requestedBy: txtOpt("requestedBy").references(() => User.id),
		startedAt: now("startedAt"),
		finishedAt: ts("finishedAt"),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("ProviderIntegrationSyncRun_connection_idempotency_unique").on(
			table.connectionId,
			table.idempotencyKey
		),
		index("ProviderIntegrationSyncRun_connection_started_idx").on(
			table.connectionId,
			table.startedAt.desc()
		),
		index("ProviderIntegrationSyncRun_provider_status_started_idx").on(
			table.providerId,
			table.status,
			table.startedAt
		),
		index("ProviderIntegrationSyncRun_certification_started_idx").on(
			table.certificationId,
			table.startedAt.desc()
		),
		index("ProviderIntegrationSyncRun_terminal_retention_idx")
			.on(table.status, table.finishedAt)
			.where(sql`${table.status} <> 'running' AND ${table.finishedAt} IS NOT NULL`),
		check(
			"ProviderIntegrationSyncRun_status_check",
			sql`${table.status} IN ('running', 'succeeded', 'partial', 'failed', 'cancelled')`
		),
	]
)

export const ProviderIntegrationSyncJob = pgTable(
	"ProviderIntegrationSyncJob",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		connectionId: txtOpt("connectionId").references(() => ProviderIntegrationConnection.id, {
			onDelete: "cascade",
		}),
		targetType: text("targetType").default("connection").notNull(),
		targetId: txt("targetId"),
		connectorKey: txt("connectorKey"),
		operation: text("operation").default("connection_test").notNull(),
		/** Queue lifecycle for pending work, not synchronization history. */
		status: text("status").default("queued").notNull(),
		trigger: text("trigger").default("scheduled").notNull(),
		priority: intDefault("priority", 100),
		attempts: intDefault("attempts", 0),
		maxAttempts: intDefault("maxAttempts", 5),
		runAfter: now("runAfter"),
		lockedAt: ts("lockedAt"),
		lockedBy: txtOpt("lockedBy"),
		idempotencyKey: txt("idempotencyKey"),
		lastError: txtOpt("lastError"),
		payloadJson: jsonb("payloadJson"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
		finishedAt: ts("finishedAt"),
	},
	(table) => [
		uniqueIndex("ProviderIntegrationSyncJob_target_idempotency_unique").on(
			table.targetType,
			table.targetId,
			table.idempotencyKey
		),
		index("ProviderIntegrationSyncJob_claim_due_idx")
			.on(table.targetType, table.priority, table.runAfter, table.createdAt, table.providerId)
			.where(sql`${table.status} = 'queued'`),
		index("ProviderIntegrationSyncJob_provider_status_idx").on(
			table.providerId,
			table.status,
			table.runAfter
		),
		index("ProviderIntegrationSyncJob_terminal_retention_idx")
			.on(table.status, table.finishedAt)
			.where(sql`${table.status} IN ('succeeded', 'failed') AND ${table.finishedAt} IS NOT NULL`),
		check(
			"ProviderIntegrationSyncJob_status_check",
			sql`${table.status} IN ('queued', 'running', 'succeeded', 'failed')`
		),
	]
)

export const ProviderIntegrationIncident = pgTable(
	"ProviderIntegrationIncident",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		connectionId: txt("connectionId").references(() => ProviderIntegrationConnection.id, {
			onDelete: "cascade",
		}),
		syncRunId: txtOpt("syncRunId").references(() => ProviderIntegrationSyncRun.id, {
			onDelete: "set null",
		}),
		mappingId: txtOpt("mappingId").references(() => ProviderIntegrationMapping.id, {
			onDelete: "set null",
		}),
		dedupeKey: txt("dedupeKey"),
		code: txt("code"),
		category: txt("category"),
		severity: text("severity").default("warning").notNull(),
		/** Lifecycle of an actionable technical problem. */
		status: text("status").default("open").notNull(),
		title: txt("title"),
		description: txt("description"),
		actionLabel: txtOpt("actionLabel"),
		actionHref: txtOpt("actionHref"),
		entityType: txtOpt("entityType"),
		entityId: txtOpt("entityId"),
		occurrenceCount: intDefault("occurrenceCount", 1),
		firstSeenAt: now("firstSeenAt"),
		lastSeenAt: now("lastSeenAt"),
		resolvedAt: ts("resolvedAt"),
		resolvedBy: txtOpt("resolvedBy").references(() => User.id),
		resolutionNote: txtOpt("resolutionNote"),
		notificationStatus: text("notificationStatus").default("pending").notNull(),
		notificationChannelsJson: jsonb("notificationChannelsJson"),
		notificationAttemptCount: intDefault("notificationAttemptCount", 0),
		notifiedAt: ts("notifiedAt"),
		notificationError: txtOpt("notificationError"),
		metadataJson: jsonb("metadataJson"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("ProviderIntegrationIncident_connection_dedupe_unique").on(
			table.connectionId,
			table.dedupeKey
		),
		index("ProviderIntegrationIncident_provider_status_severity_idx").on(
			table.providerId,
			table.status,
			table.severity
		),
		index("ProviderIntegrationIncident_connection_last_seen_idx").on(
			table.connectionId,
			table.lastSeenAt
		),
		index("ProviderIntegrationIncident_open_last_seen_idx")
			.on(table.lastSeenAt.desc())
			.where(sql`${table.status} = 'open'`),
		check("ProviderIntegrationIncident_status_check", sql`${table.status} IN ('open', 'resolved')`),
		check(
			"ProviderIntegrationIncident_severity_check",
			sql`${table.severity} IN ('info', 'warning', 'error', 'critical')`
		),
	]
)

export const ProviderAuditLog = pgTable(
	"ProviderAuditLog",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		actorUserId: txtOpt("actorUserId").references(() => User.id),
		action: txt("action"),
		entityType: txt("entityType"),
		entityId: txtOpt("entityId"),
		beforeJson: jsonb("beforeJson"),
		afterJson: jsonb("afterJson"),
		riskLevel: text("riskLevel").default("low").notNull(),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("ProviderAuditLog_provider_created_idx").on(table.providerId, table.createdAt),
		index("ProviderAuditLog_provider_entity_type_idx").on(table.providerId, table.entityType),
	]
)

/** Append-only, cross-domain operational audit stream. */
export const AuditEvent = pgTable(
	"AuditEvent",
	{
		id: pk(),
		requestId: txt("requestId"),
		actorUserId: txtOpt("actorUserId").references(() => User.id),
		actorRoleKeysJson: jsonb("actorRoleKeysJson"),
		providerId: txtOpt("providerId").references(() => Provider.id),
		action: txt("action"),
		entityType: txt("entityType"),
		entityId: txtOpt("entityId"),
		outcome: text("outcome").default("succeeded").notNull(),
		riskLevel: text("riskLevel").default("low").notNull(),
		beforeJson: jsonb("beforeJson"),
		afterJson: jsonb("afterJson"),
		contextJson: jsonb("contextJson"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("AuditEvent_request_created_idx").on(table.requestId, table.createdAt),
		index("AuditEvent_actor_created_idx").on(table.actorUserId, table.createdAt),
		index("AuditEvent_provider_created_idx").on(table.providerId, table.createdAt),
		index("AuditEvent_entity_created_idx").on(table.entityType, table.entityId, table.createdAt),
		check(
			"AuditEvent_outcome_check",
			sql`${table.outcome} IN ('attempted', 'succeeded', 'denied', 'failed')`
		),
		check(
			"AuditEvent_risk_check",
			sql`${table.riskLevel} IN ('low', 'medium', 'high', 'critical')`
		),
	]
)

export const SensitiveDataAccessEvent = pgTable(
	"SensitiveDataAccessEvent",
	{
		id: pk(),
		auditEventId: txtOpt("auditEventId").references(() => AuditEvent.id),
		requestId: txt("requestId"),
		actorUserId: txtOpt("actorUserId").references(() => User.id),
		providerId: txtOpt("providerId").references(() => Provider.id),
		resourceType: txt("resourceType"),
		resourceId: txtOpt("resourceId"),
		accessType: text("accessType").notNull(),
		reason: txt("reason"),
		fieldsJson: jsonb("fieldsJson"),
		success: boolDefault("success", true),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("SensitiveDataAccessEvent_actor_created_idx").on(table.actorUserId, table.createdAt),
		index("SensitiveDataAccessEvent_resource_created_idx").on(
			table.resourceType,
			table.resourceId,
			table.createdAt
		),
		check(
			"SensitiveDataAccessEvent_type_check",
			sql`${table.accessType} IN ('reveal', 'download', 'export')`
		),
	]
)

/** Cross-domain idempotency record; a key cannot be reused with a different command hash. */
export const CommandIdempotency = pgTable(
	"CommandIdempotency",
	{
		id: pk(),
		scope: txt("scope"),
		key: txt("key"),
		requestHash: txt("requestHash"),
		status: text("status").default("started").notNull(),
		responseJson: jsonb("responseJson"),
		actorUserId: txtOpt("actorUserId").references(() => User.id),
		requestId: txt("requestId"),
		expiresAt: tsReq("expiresAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("CommandIdempotency_scope_key_unique").on(table.scope, table.key),
		index("CommandIdempotency_expires_idx").on(table.expiresAt),
		check(
			"CommandIdempotency_status_check",
			sql`${table.status} IN ('started', 'succeeded', 'failed')`
		),
	]
)

export const ProviderComplianceAssignment = pgTable(
	"ProviderComplianceAssignment",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		domain: txt("domain"),
		entityId: txt("entityId"),
		assigneeEmail: txtOpt("assigneeEmail"),
		slaHours: intDefault("slaHours", 48),
		slaDueAt: tsReq("slaDueAt"),
		status: text("status").default("open").notNull(),
		notes: txtOpt("notes"),
		createdBy: txtOpt("createdBy").references(() => User.id),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderComplianceAssignment_provider_domain_status_idx").on(
			table.providerId,
			table.domain,
			table.status
		),
		index("ProviderComplianceAssignment_slaDueAt_idx").on(table.slaDueAt),
		index("ProviderComplianceAssignment_provider_entity_idx").on(table.providerId, table.entityId),
		uniqueIndex("ProviderComplianceAssignment_open_unique")
			.on(table.providerId, table.domain, table.entityId)
			.where(sql`${table.status} = 'open'`),
		check(
			"ProviderComplianceAssignment_domain_check",
			sql`${table.domain} IN ('verification', 'fiscal', 'documents', 'payments')`
		),
		check(
			"ProviderComplianceAssignment_status_check",
			sql`${table.status} IN ('open', 'done', 'canceled')`
		),
		check("ProviderComplianceAssignment_sla_hours_check", sql`${table.slaHours} BETWEEN 1 AND 168`),
	]
)

/** Casework coordinates domain sources; it never replaces their source of truth. */
export const ComplianceCase = pgTable(
	"ComplianceCase",
	{
		id: pk(),
		caseNumber: txt("caseNumber"),
		providerId: txt("providerId").references(() => Provider.id),
		caseType: text("caseType").default("provider_compliance").notNull(),
		domain: txt("domain"),
		status: text("status").default("open").notNull(),
		stage: text("stage").default("triage").notNull(),
		priority: text("priority").default("normal").notNull(),
		riskTier: text("riskTier").default("standard").notNull(),
		sourceType: txt("sourceType"),
		sourceRef: txt("sourceRef"),
		policyVersionId: txtOpt("policyVersionId"),
		summary: txtOpt("summary"),
		resolutionCode: txtOpt("resolutionCode"),
		openedAt: now("openedAt"),
		resolvedAt: ts("resolvedAt"),
		closedAt: ts("closedAt"),
		reopenedAt: ts("reopenedAt"),
		version: intDefault("version", 1),
		createdBy: txtOpt("createdBy").references(() => User.id),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("ComplianceCase_caseNumber_unique").on(table.caseNumber),
		index("ComplianceCase_status_priority_opened_idx").on(
			table.status,
			table.priority,
			table.openedAt
		),
		index("ComplianceCase_provider_status_idx").on(table.providerId, table.status),
		index("ComplianceCase_domain_status_priority_idx").on(
			table.domain,
			table.status,
			table.priority
		),
		uniqueIndex("ComplianceCase_active_source_unique")
			.on(table.providerId, table.domain, table.sourceType, table.sourceRef)
			.where(sql`${table.status} IN ('open', 'in_review', 'waiting_information', 'blocked')`),
		check(
			"ComplianceCase_domain_check",
			sql`${table.domain} IN ('verification', 'fiscal', 'documents', 'payments')`
		),
		check(
			"ComplianceCase_status_check",
			sql`${table.status} IN ('open', 'in_review', 'waiting_information', 'blocked', 'resolved', 'closed', 'canceled')`
		),
		check(
			"ComplianceCase_priority_check",
			sql`${table.priority} IN ('low', 'normal', 'high', 'critical')`
		),
		check(
			"ComplianceCase_riskTier_check",
			sql`${table.riskTier} IN ('standard', 'elevated', 'high')`
		),
	]
)

export const CaseTask = pgTable(
	"CaseTask",
	{
		id: pk(),
		caseId: txt("caseId").references(() => ComplianceCase.id, { onDelete: "restrict" }),
		taskKey: txt("taskKey"),
		taskType: text("taskType").default("review_requirement").notNull(),
		status: text("status").default("open").notNull(),
		requirementKey: txtOpt("requirementKey"),
		assigneeEmail: txtOpt("assigneeEmail"),
		dueAt: ts("dueAt"),
		completedAt: ts("completedAt"),
		blockedReasonCode: txtOpt("blockedReasonCode"),
		/** Durable IAM identity; email remains a display/backfill snapshot during cutover. */
		assigneeUserId: txtOpt("assigneeUserId").references(() => User.id, { onDelete: "restrict" }),
		version: intDefault("version", 1),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("CaseTask_case_taskKey_unique").on(table.caseId, table.taskKey),
		index("CaseTask_status_due_idx").on(table.status, table.dueAt),
		index("CaseTask_assignee_status_idx").on(table.assigneeEmail, table.status),
		index("CaseTask_assignee_user_status_idx").on(table.assigneeUserId, table.status),
		check(
			"CaseTask_status_check",
			sql`${table.status} IN ('open', 'in_progress', 'blocked', 'completed', 'canceled')`
		),
	]
)

export const CaseAssignmentEvent = pgTable(
	"CaseAssignmentEvent",
	{
		id: pk(),
		caseId: txt("caseId").references(() => ComplianceCase.id, { onDelete: "restrict" }),
		taskId: txtOpt("taskId").references(() => CaseTask.id, { onDelete: "restrict" }),
		eventType: txt("eventType"),
		fromAssigneeEmail: txtOpt("fromAssigneeEmail"),
		toAssigneeEmail: txtOpt("toAssigneeEmail"),
		reasonCode: txtOpt("reasonCode"),
		actorUserId: txtOpt("actorUserId").references(() => User.id),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("CaseAssignmentEvent_case_created_idx").on(table.caseId, table.createdAt),
		check(
			"CaseAssignmentEvent_type_check",
			sql`${table.eventType} IN ('assigned', 'reassigned', 'unassigned', 'backfilled')`
		),
	]
)

export const CaseSlaTimer = pgTable(
	"CaseSlaTimer",
	{
		id: pk(),
		caseId: txt("caseId").references(() => ComplianceCase.id, { onDelete: "restrict" }),
		timerKey: text("timerKey").default("resolution").notNull(),
		policyKey: txt("policyKey"),
		status: text("status").default("running").notNull(),
		startedAt: now("startedAt"),
		dueAt: tsReq("dueAt"),
		pausedAt: ts("pausedAt"),
		breachedAt: ts("breachedAt"),
		stoppedAt: ts("stoppedAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("CaseSlaTimer_case_timer_unique").on(table.caseId, table.timerKey),
		index("CaseSlaTimer_due_running_idx").on(table.dueAt, table.status),
		check(
			"CaseSlaTimer_status_check",
			sql`${table.status} IN ('running', 'paused', 'breached', 'stopped')`
		),
	]
)

export const CaseLink = pgTable(
	"CaseLink",
	{
		id: pk(),
		fromCaseId: txt("fromCaseId").references(() => ComplianceCase.id, { onDelete: "restrict" }),
		toCaseId: txt("toCaseId").references(() => ComplianceCase.id, { onDelete: "restrict" }),
		linkType: txt("linkType"),
		createdBy: txtOpt("createdBy").references(() => User.id),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("CaseLink_unique").on(table.fromCaseId, table.toCaseId, table.linkType),
		check(
			"CaseLink_type_check",
			sql`${table.linkType} IN ('duplicate', 'reverification', 'appeal', 'related_incident')`
		),
		check("CaseLink_not_self_check", sql`${table.fromCaseId} <> ${table.toCaseId}`),
	]
)

/** Business decision lifecycle. AuditEvent remains the security/technical trail. */
export const CaseDecision = pgTable(
	"CaseDecision",
	{
		id: pk(),
		caseId: txt("caseId").references(() => ComplianceCase.id, { onDelete: "restrict" }),
		decision: txt("decision"),
		reasonCodeId: txt("reasonCodeId").references(() => ComplianceDecisionReason.id, {
			onDelete: "restrict",
		}),
		policyVersionId: txt("policyVersionId").references(() => CompliancePolicyVersion.id, {
			onDelete: "restrict",
		}),
		caseVersion: int("caseVersion"),
		evidenceSnapshotJson: jsonb("evidenceSnapshotJson"),
		impactSnapshotJson: jsonb("impactSnapshotJson"),
		comment: txtOpt("comment"),
		status: text("status").default("draft").notNull(),
		proposedByUserId: txt("proposedByUserId").references(() => User.id, {
			onDelete: "restrict",
		}),
		proposedAt: ts("proposedAt"),
		appliedAt: ts("appliedAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("CaseDecision_case_created_idx").on(table.caseId, table.createdAt),
		uniqueIndex("CaseDecision_case_version_active_unique")
			.on(table.caseId, table.caseVersion)
			.where(
				sql`${table.status} IN ('proposed', 'pending_approval', 'approved', 'applying', 'applied')`
			),
		check(
			"CaseDecision_decision_check",
			sql`${table.decision} IN ('approved', 'rejected', 'requires_attention', 'request_information')`
		),
		check(
			"CaseDecision_status_check",
			sql`${table.status} IN ('draft', 'proposed', 'pending_approval', 'approved', 'rejected', 'applying', 'applied', 'failed', 'canceled')`
		),
		check("CaseDecision_case_version_check", sql`${table.caseVersion} >= 1`),
	]
)

export const CaseDecisionApproval = pgTable(
	"CaseDecisionApproval",
	{
		id: pk(),
		decisionId: txt("decisionId").references(() => CaseDecision.id, { onDelete: "restrict" }),
		actorUserId: txt("actorUserId").references(() => User.id, { onDelete: "restrict" }),
		vote: txt("vote"),
		reason: txtOpt("reason"),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("CaseDecisionApproval_decision_actor_unique").on(
			table.decisionId,
			table.actorUserId
		),
		check("CaseDecisionApproval_vote_check", sql`${table.vote} IN ('approved', 'rejected')`),
	]
)

/** Human-readable, append-only case timeline; never stores raw evidence or secrets. */
export const CaseActivityEvent = pgTable(
	"CaseActivityEvent",
	{
		id: pk(),
		caseId: txt("caseId").references(() => ComplianceCase.id, { onDelete: "restrict" }),
		eventType: txt("eventType"),
		actorUserId: txtOpt("actorUserId").references(() => User.id, { onDelete: "restrict" }),
		summary: txt("summary"),
		metadataJson: jsonb("metadataJson"),
		createdAt: now("createdAt"),
	},
	(table) => [index("CaseActivityEvent_case_created_idx").on(table.caseId, table.createdAt)]
)

export const SavedCaseView = pgTable(
	"SavedCaseView",
	{
		id: pk(),
		ownerUserId: txt("ownerUserId").references(() => User.id, { onDelete: "restrict" }),
		name: txt("name"),
		scope: text("scope").default("private").notNull(),
		filtersJson: jsonb("filtersJson").notNull(),
		sortJson: jsonb("sortJson"),
		visibleColumnsJson: jsonb("visibleColumnsJson"),
		isDefault: boolDefault("isDefault", false),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("SavedCaseView_owner_name_unique").on(table.ownerUserId, table.name),
		index("SavedCaseView_owner_default_idx").on(table.ownerUserId, table.isDefault),
		check("SavedCaseView_scope_check", sql`${table.scope} IN ('private', 'team')`),
	]
)

export const CompliancePolicySet = pgTable(
	"CompliancePolicySet",
	{
		id: pk(),
		key: txt("key"),
		label: txt("label"),
		country: txt("country"),
		vertical: txt("vertical"),
		collectionModel: txt("collectionModel"),
		/** Casework seeds remain isolated from commercial authorization policies. */
		policyScope: text("policyScope").default("casework").notNull(),
		holderType: txtOpt("holderType"),
		jurisdictionRole: text("jurisdictionRole").default("product").notNull(),
		status: text("status").default("active").notNull(),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("CompliancePolicySet_key_unique").on(table.key),
		check("CompliancePolicySet_status_check", sql`${table.status} IN ('active', 'retired')`),
		check(
			"CompliancePolicySet_scope_check",
			sql`${table.policyScope} IN ('casework', 'commercial')`
		),
		check(
			"CompliancePolicySet_holderType_check",
			sql`${table.holderType} IS NULL OR ${table.holderType} IN ('persona_natural', 'entidad')`
		),
		check(
			"CompliancePolicySet_jurisdictionRole_check",
			sql`${table.jurisdictionRole} IN ('holder', 'tax', 'payout', 'product')`
		),
	]
)
export const CompliancePolicyVersion = pgTable(
	"CompliancePolicyVersion",
	{
		id: pk(),
		policySetId: txt("policySetId").references(() => CompliancePolicySet.id, {
			onDelete: "restrict",
		}),
		version: int("version"),
		status: text("status").default("draft").notNull(),
		effectiveFrom: tsReq("effectiveFrom"),
		effectiveTo: ts("effectiveTo"),
		approvedBy: txtOpt("approvedBy").references(() => User.id),
		approvedAt: ts("approvedAt"),
		approvalReference: txtOpt("approvalReference"),
		/** Exact operational tuple for commercial tour versions. */
		contextJson: jsonb("contextJson"),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("CompliancePolicyVersion_set_version_unique").on(table.policySetId, table.version),
		index("CompliancePolicyVersion_active_idx").on(
			table.policySetId,
			table.status,
			table.effectiveFrom
		),
		check(
			"CompliancePolicyVersion_status_check",
			sql`${table.status} IN ('draft', 'published', 'retired')`
		),
	]
)
/** Independent signatures required before a commercial tour version may publish. */
export const CommercialPolicyApproval = pgTable(
	"CommercialPolicyApproval",
	{
		id: pk(),
		policyVersionId: txt("policyVersionId").references(() => CompliancePolicyVersion.id, {
			onDelete: "restrict",
		}),
		approvalArea: txt("approvalArea"),
		approverUserId: txt("approverUserId").references(() => User.id, { onDelete: "restrict" }),
		approvalReference: txt("approvalReference"),
		approvedAt: tsReq("approvedAt"),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("CommercialPolicyApproval_version_area_unique").on(
			table.policyVersionId,
			table.approvalArea
		),
		check(
			"CommercialPolicyApproval_area_check",
			sql`${table.approvalArea} IN ('policy', 'finance', 'tour_operations')`
		),
	]
)
export const ComplianceRequirementRule = pgTable(
	"ComplianceRequirementRule",
	{
		id: pk(),
		policyVersionId: txt("policyVersionId").references(() => CompliancePolicyVersion.id, {
			onDelete: "restrict",
		}),
		domain: txt("domain"),
		requirementKey: txt("requirementKey"),
		required: boolDefault("required", true),
		conditionJson: jsonb("conditionJson"),
		capabilitiesJson: jsonb("capabilitiesJson"),
		acceptedEvidenceJson: jsonb("acceptedEvidenceJson"),
		blockingAction: txtOpt("blockingAction"),
		reviewOwner: txtOpt("reviewOwner"),
		sourceKind: txtOpt("sourceKind"),
		sourceReference: txtOpt("sourceReference"),
		sourceCheckedAt: ts("sourceCheckedAt"),
		slaHours: intDefault("slaHours", 48),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("ComplianceRequirementRule_version_requirement_unique").on(
			table.policyVersionId,
			table.requirementKey
		),
		check(
			"ComplianceRequirementRule_domain_check",
			sql`${table.domain} IN ('verification', 'fiscal', 'documents', 'payments')`
		),
		check("ComplianceRequirementRule_sla_check", sql`${table.slaHours} BETWEEN 1 AND 168`),
		check(
			"ComplianceRequirementRule_source_kind_check",
			sql`${table.sourceKind} IS NULL OR ${table.sourceKind} IN ('legal', 'contract', 'fastt_policy')`
		),
	]
)
export const ComplianceDecisionReason = pgTable(
	"ComplianceDecisionReason",
	{
		id: pk(),
		policyVersionId: txt("policyVersionId").references(() => CompliancePolicyVersion.id, {
			onDelete: "restrict",
		}),
		code: txt("code"),
		domain: txtOpt("domain"),
		decision: txt("decision"),
		label: txt("label"),
		requiresComment: boolDefault("requiresComment", false),
		active: boolDefault("active", true),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("ComplianceDecisionReason_version_code_unique").on(
			table.policyVersionId,
			table.code
		),
		check(
			"ComplianceDecisionReason_domain_check",
			sql`${table.domain} IS NULL OR ${table.domain} IN ('verification', 'fiscal', 'documents', 'payments')`
		),
		check(
			"ComplianceDecisionReason_decision_check",
			sql`${table.decision} IN ('approved', 'rejected', 'requires_attention', 'request_information')`
		),
	]
)

export const DomainEventOutbox = pgTable(
	"DomainEventOutbox",
	{
		id: pk(),
		eventType: txt("eventType"),
		aggregateType: txt("aggregateType"),
		aggregateId: txt("aggregateId"),
		dedupeKey: txt("dedupeKey"),
		payloadJson: jsonb("payloadJson").notNull(),
		status: text("status").default("pending").notNull(),
		attempts: intDefault("attempts", 0),
		availableAt: now("availableAt"),
		lockedAt: ts("lockedAt"),
		lockedBy: txtOpt("lockedBy"),
		publishedAt: ts("publishedAt"),
		lastError: txtOpt("lastError"),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("DomainEventOutbox_dedupe_unique").on(table.dedupeKey),
		index("DomainEventOutbox_pending_idx")
			.on(table.status, table.availableAt, table.createdAt)
			.where(sql`${table.status} = 'pending'`),
		check(
			"DomainEventOutbox_status_check",
			sql`${table.status} IN ('pending', 'processing', 'published', 'failed')`
		),
	]
)

export const ProviderConfigurationState = pgTable(
	"ProviderConfigurationState",
	{
		providerId: text("providerId")
			.primaryKey()
			.references(() => Provider.id),
		canPublish: boolDefault("canPublish", false),
		canAcceptBookings: boolDefault("canAcceptBookings", false),
		canCollectPayments: boolDefault("canCollectPayments", false),
		canUseIntegrations: boolDefault("canUseIntegrations", false),
		readinessPercent: intDefault("readinessPercent", 0),
		readinessJson: jsonb("readinessJson"),
		countsJson: jsonb("countsJson"),
		blockersJson: jsonb("blockersJson"),
		risksJson: jsonb("risksJson"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderConfigurationState_canPublish_idx").on(table.canPublish),
		index("ProviderConfigurationState_canAcceptBookings_idx").on(table.canAcceptBookings),
		index("ProviderConfigurationState_canCollectPayments_idx").on(table.canCollectPayments),
	]
)

export const ProviderVerification = pgTable(
	"ProviderVerification",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		status: text("status").default("pending").notNull(),
		reason: txtOpt("reason"),
		reviewedAt: ts("reviewedAt"),
		reviewedBy: txtOpt("reviewedBy").references(() => User.id),
		metadataJson: jsonb("metadataJson"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("ProviderVerification_providerId_status_idx").on(table.providerId, table.status),
		index("ProviderVerification_providerId_created_idx").on(
			table.providerId,
			table.createdAt,
			table.id
		),
	]
)

export const ProviderUser = pgTable(
	"ProviderUser",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		userId: txt("userId").references(() => User.id),
		role: text("role").default("owner").notNull(),
		permissionsJson: jsonb("permissionsJson"),
		workspaceExperience: text("workspaceExperience").default("essential").notNull(),
		workspaceExperienceUpdatedAt: ts("workspaceExperienceUpdatedAt"),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("ProviderUser_providerId_userId_unique").on(table.providerId, table.userId),
		index("ProviderUser_userId_idx").on(table.userId),
	]
)

export const ProviderInvitation = pgTable(
	"ProviderInvitation",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		email: txt("email"),
		role: txt("role"),
		status: text("status").default("pending").notNull(),
		token: txtOpt("token"),
		invitedBy: txt("invitedBy").references(() => User.id),
		acceptedAt: ts("acceptedAt"),
		expiresAt: tsReq("expiresAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderInvitation_providerId_status_idx").on(table.providerId, table.status),
		index("ProviderInvitation_providerId_email_idx").on(table.providerId, table.email),
		uniqueIndex("ProviderInvitation_token_unique").on(table.token),
		index("ProviderInvitation_providerId_created_idx").on(
			table.providerId,
			table.createdAt,
			table.id
		),
	]
)

export const Product = pgTable(
	"Product",
	{
		id: pk(),
		name: txt("name"),
		productType: txt("productType"),
		creationDate: now("creationDate"),
		lastUpdated: now("lastUpdated"),
		providerId: txt("providerId").references(() => Provider.id),
		dataClass: text("dataClass").default("production").notNull(),
		/** Canonical lifecycle for marketplace availability; never stored in a side table. */
		publicationState: text("publicationState").default("draft").notNull(),
		/** Last evaluated blockers for the current product aggregate. */
		publicationValidationErrorsJson: jsonb("publicationValidationErrorsJson"),
		publicationUpdatedAt: now("publicationUpdatedAt"),
	},
	(table) => [
		index("Product_providerId_productType_idx").on(table.providerId, table.productType),
		index("Product_providerId_idx").on(table.providerId),
		index("Product_provider_publication_idx").on(table.providerId, table.publicationState),
		index("Product_publication_discovery_idx").on(table.publicationState, table.dataClass),
		check(
			"Product_publicationState_check",
			sql`${table.publicationState} IN ('draft', 'ready', 'published')`
		),
	]
)

/**
 * The resumable, non-sensitive navigation state for a product preparation
 * flow. Product fields remain canonical in their own aggregates; this table
 * only records where the operator should resume.
 */
export const ProviderPreparationSession = pgTable(
	"ProviderPreparationSession",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id, { onDelete: "cascade" }),
		userId: txt("userId").references(() => User.id, { onDelete: "cascade" }),
		productId: txtOpt("productId").references(() => Product.id, { onDelete: "cascade" }),
		playbookId: txt("playbookId"),
		writeVersion: intDefault("writeVersion", 1),
		vertical: txt("vertical"),
		stepId: txt("stepId"),
		variantId: txtOpt("variantId"),
		ratePlanId: txtOpt("ratePlanId"),
		lastPath: txt("lastPath"),
		status: text("status").default("active").notNull(),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("ProviderPreparationSession_owner_product_playbook_unique").on(
			table.providerId,
			table.userId,
			table.productId,
			table.playbookId
		),
		index("ProviderPreparationSession_owner_status_updated_idx").on(
			table.providerId,
			table.userId,
			table.status,
			table.updatedAt
		),
		index("ProviderPreparationSession_product_idx").on(table.productId),
		check(
			"ProviderPreparationSession_playbook_check",
			sql`${table.playbookId} IN ('launch', 'launch-tour', 'complete-to-publish')`
		),
		check("ProviderPreparationSession_vertical_check", sql`${table.vertical} IN ('hotel', 'tour')`),
		check(
			"ProviderPreparationSession_status_check",
			sql`${table.status} IN ('active', 'completed', 'abandoned')`
		),
	]
)

export const ProviderOptionPreparationSession = pgTable(
	"ProviderOptionPreparationSession",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id, { onDelete: "cascade" }),
		userId: txt("userId").references(() => User.id, { onDelete: "cascade" }),
		productId: txtOpt("productId").references(() => Product.id, { onDelete: "cascade" }),
		playbookId: txt("playbookId"),
		writeVersion: intDefault("writeVersion", 1),
		vertical: txt("vertical"),
		stepId: txt("stepId"),
		variantId: txtOpt("variantId"),
		ratePlanId: txtOpt("ratePlanId"),
		entryIntent: text("entryIntent")
			.$type<"first_publication" | "additional_option">()
			.default("additional_option")
			.notNull(),
		handoffAt: timestamp("handoffAt", { withTimezone: true }),
		creationIntent: jsonb("creationIntent").$type<{
			mode: "schedule"
			sourceVariantId: string
			sourceRatePlanId?: string
			reusePrice: boolean
			reuseConditions: boolean
			sourceFingerprint: string
		}>(),
		lastPath: txt("lastPath"),
		status: text("status").default("active").notNull(),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderOptionPreparationSession_owner_status_updated_idx").on(
			table.providerId,
			table.userId,
			table.status,
			table.updatedAt
		),
		index("ProviderOptionPreparationSession_product_idx").on(table.productId),
		uniqueIndex("ProviderOptionPreparationSession_first_active_idx")
			.on(table.providerId, table.userId, table.productId)
			.where(sql`${table.entryIntent} = 'first_publication' AND ${table.status} = 'active'`),
		check(
			"ProviderOptionPreparationSession_entryIntent_check",
			sql`${table.entryIntent} IN ('first_publication', 'additional_option')`
		),
		check(
			"ProviderOptionPreparationSession_playbook_check",
			sql`${table.playbookId} = 'add-tour-option'`
		),
		check(
			"ProviderOptionPreparationSession_vertical_check",
			sql`${table.vertical} IN ('hotel', 'tour')`
		),
		check(
			"ProviderOptionPreparationSession_status_check",
			sql`${table.status} IN ('active', 'completed', 'abandoned')`
		),
	]
)

/** Product discovery geography. */
export const ProductGeoPlace = pgTable(
	"ProductGeoPlace",
	{
		id: pk(),
		productId: txt("productId").references(() => Product.id, { onDelete: "cascade" }),
		placeId: txt("placeId").references(() => GeoPlace.id),
		role: text("role").default("primary_discovery").notNull(),
		isPrimary: boolDefault("isPrimary", false),
		source: text("source").default("manual").notNull(),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("ProductGeoPlace_product_place_role_unique").on(
			table.productId,
			table.placeId,
			table.role
		),
		uniqueIndex("ProductGeoPlace_one_primary_product_unique")
			.on(table.productId)
			.where(sql`${table.isPrimary} = true`),
		index("ProductGeoPlace_place_role_product_idx").on(table.placeId, table.role, table.productId),
		index("ProductGeoPlace_product_role_idx").on(table.productId, table.role),
		check(
			"ProductGeoPlace_role_check",
			sql`${table.role} IN ('primary_discovery', 'secondary_discovery', 'service_area', 'meeting_area')`
		),
		check(
			"ProductGeoPlace_primary_role_check",
			sql`${table.isPrimary} = false OR ${table.role} = 'primary_discovery'`
		),
	]
)

/** Immutable record of administrative changes to canonical product geography. */
export const ProductGeoPlaceActivity = pgTable(
	"ProductGeoPlaceActivity",
	{
		id: pk(),
		productId: txt("productId").references(() => Product.id, { onDelete: "cascade" }),
		previousPlaceId: txtOpt("previousPlaceId").references(() => GeoPlace.id),
		placeId: txt("placeId").references(() => GeoPlace.id),
		actorId: txtOpt("actorId").references(() => User.id),
		source: txt("source"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("ProductGeoPlaceActivity_product_created_idx").on(table.productId, table.createdAt),
	]
)

/** Immutable operational evidence for the controlled public-to-receipt certification suite. */
export const MarketplaceCommercialCertificationRun = pgTable(
	"MarketplaceCommercialCertificationRun",
	{
		id: pk(),
		suiteVersion: txt("suiteVersion"),
		status: text("status").default("prepared").notNull(),
		providerId: txtOpt("providerId").references(() => Provider.id),
		hotelProductId: txtOpt("hotelProductId").references(() => Product.id),
		tourProductId: txtOpt("tourProductId").references(() => Product.id),
		checkIn: dayOpt("checkIn"),
		checkOut: dayOpt("checkOut"),
		evidenceJson: jsonb("evidenceJson").notNull(),
		failureJson: jsonb("failureJson"),
		startedAt: now("startedAt"),
		completedAt: ts("completedAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("MarketplaceCommercialCertificationRun_suite_started_unique").on(
			table.suiteVersion,
			table.startedAt
		),
		index("MarketplaceCommercialCertificationRun_status_started_idx").on(
			table.status,
			table.startedAt.desc()
		),
		check(
			"MarketplaceCommercialCertificationRun_status_check",
			sql`${table.status} IN ('prepared', 'running', 'passed', 'failed')`
		),
	]
)

export const ProductOperationalSurface = pgTable(
	"ProductOperationalSurface",
	{
		productId: text("productId")
			.primaryKey()
			.references(() => Product.id),
		providerId: txt("providerId").references(() => Provider.id),
		productName: txt("productName"),
		productType: txt("productType"),
		status: text("status").default("draft").notNull(),
		preparationStatusLabel: text("preparationStatusLabel").default("En preparación").notNull(),
		preparationStatusVariant: text("preparationStatusVariant").default("warning").notNull(),
		isPublished: boolDefault("isPublished", false),
		readinessPercent: intDefault("readinessPercent", 0),
		blockerCount: intDefault("blockerCount", 0),
		blockerPreviewJson: jsonb("blockerPreviewJson"),
		readyToPublish: boolDefault("readyToPublish", false),
		continuePreparationHref: txt("continuePreparationHref"),
		previewHref: txt("previewHref"),
		nextStepLabel: txtOpt("nextStepLabel"),
		preparationUpdatedAt: now("preparationUpdatedAt"),
		subtypeSummary: txtOpt("subtypeSummary"),
		imagePreviewJson: jsonb("imagePreviewJson"),
		coverImageJson: jsonb("coverImageJson"),
		variantCount: intDefault("variantCount", 0),
		activeVariantCount: intDefault("activeVariantCount", 0),
		defaultRatePlanIdsJson: jsonb("defaultRatePlanIdsJson"),
		policyCoverageStateJson: jsonb("policyCoverageStateJson"),
		conditionsHref: txtOpt("conditionsHref"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProductOperationalSurface_provider_updated_idx").on(table.providerId, table.updatedAt),
		index("ProductOperationalSurface_provider_status_idx").on(table.providerId, table.status),
		index("ProductOperationalSurface_provider_ready_idx").on(
			table.providerId,
			table.readyToPublish
		),
		check(
			"ProductOperationalSurface_preparation_status_variant_check",
			sql`${table.preparationStatusVariant} IN ('success', 'info', 'warning')`
		),
		check(
			"ProductOperationalSurface_readiness_percent_check",
			sql`${table.readinessPercent} BETWEEN 0 AND 100`
		),
		check("ProductOperationalSurface_blocker_count_check", sql`${table.blockerCount} >= 0`),
	]
)

export const HouseRule = pgTable(
	"HouseRule",
	{
		id: pk(),
		productId: txt("productId").references(() => Product.id),
		scope: text("scope").default("product").notNull(),
		scopeId: txtOpt("scopeId").references(() => Variant.id, { onDelete: "cascade" }),
		type: txt("type"),
		payloadJson: jsonb("payloadJson").notNull(),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("HouseRule_productId_scope_idx").on(table.productId, table.scope),
		uniqueIndex("HouseRule_product_type_unique")
			.on(table.productId, table.type)
			.where(sql`${table.scope} = 'product'`),
		uniqueIndex("HouseRule_variant_type_unique")
			.on(table.scopeId, table.type)
			.where(sql`${table.scope} = 'variant'`),
		check("HouseRule_scope_check", sql`${table.scope} IN ('product', 'variant')`),
		check(
			"HouseRule_scope_shape_check",
			sql`(${table.scope} = 'product' AND ${table.scopeId} IS NULL) OR (${table.scope} = 'variant' AND ${table.scopeId} IS NOT NULL)`
		),
		check(
			"HouseRule_variant_type_check",
			sql`${table.scope} = 'product' OR ${table.type} IN ('Pets', 'Smoking', 'Access', 'Safety', 'ExtraBeds')`
		),
	]
)

/** Marketplace category taxonomy (Things to Do / Experiences discovery). */
export const ProductCategory = pgTable(
	"ProductCategory",
	{
		id: pk(),
		slug: txt("slug"),
		name: txt("name"),
		vertical: txt("vertical"),
		sortOrder: intDefault("sortOrder", 0),
		classificationKind: text("classificationKind").default("legacy").notNull(),
		parentCategoryId: text("parentCategoryId").references((): AnyPgColumn => ProductCategory.id),
		searchAliasesJson: jsonb("searchAliasesJson").default([]).notNull(),
		allowedAdditionalThemeIds: text("allowedAdditionalThemeIds").array().default([]).notNull(),
		themeCompatibilityRevision: integer("themeCompatibilityRevision").default(0).notNull(),
		isActive: boolDefault("isActive", true),
		dataClass: text("dataClass").default("production").notNull(),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("ProductCategory_parent_idx").on(table.parentCategoryId),
		check(
			"ProductCategory_kind_check",
			sql`${table.classificationKind} IN ('legacy', 'family', 'activity') AND ((${table.classificationKind} = 'activity') = (${table.parentCategoryId} IS NOT NULL))`
		),
		check(
			"ProductCategory_aliases_check",
			sql`jsonb_typeof(${table.searchAliasesJson}) = 'array' AND jsonb_array_length(${table.searchAliasesJson}) <= 20`
		),
		uniqueIndex("ProductCategory_vertical_slug_unique").on(table.vertical, table.slug),
		index("ProductCategory_vertical_idx").on(table.vertical),
		check("ProductCategory_slug_format_check", sql`${table.slug} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'`),
		check("ProductCategory_vertical_format_check", sql`${table.vertical} ~ '^[a-z][a-z0-9_]*$'`),
	]
)

export const ProductCategoryLink = pgTable(
	"ProductCategoryLink",
	{
		id: pk(),
		productId: txt("productId").references(() => Product.id),
		categoryId: txt("categoryId").references(() => ProductCategory.id),
		assignmentKind: text("assignmentKind").default("legacy").notNull(),
		createdAt: now("createdAt"),
	},
	(table) => [
		check(
			"ProductCategoryLink_assignment_check",
			sql`${table.assignmentKind} IN ('legacy', 'additional_theme')`
		),
		uniqueIndex("ProductCategoryLink_product_category_unique").on(
			table.productId,
			table.categoryId
		),
		index("ProductCategoryLink_categoryId_idx").on(table.categoryId),
		index("ProductCategoryLink_productId_idx").on(table.productId),
	]
)

export const ProductReview = pgTable(
	"ProductReview",
	{
		id: pk(),
		productId: txt("productId").references(() => Product.id),
		userId: txtOpt("userId").references(() => User.id),
		/** Verified post-activity review — one per booking when set. */
		bookingId: txtOpt("bookingId").references(() => Booking.id),
		rating: int("rating"),
		body: txtOpt("body"),
		status: text("status").default("pending").notNull(),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProductReview_product_status_idx").on(table.productId, table.status),
		index("ProductReview_product_rating_idx").on(table.productId, table.rating),
		index("ProductReview_bookingId_idx").on(table.bookingId),
		uniqueIndex("ProductReview_bookingId_unique").on(table.bookingId),
		check("ProductReview_rating_check", sql`${table.rating} >= 1 AND ${table.rating} <= 5`),
		check(
			"ProductReview_status_check",
			sql`${table.status} in ('published', 'pending', 'rejected', 'hidden')`
		),
	]
)

/** Guest marketplace telemetry for cross-sell attribution. */
export const MarketplaceEvent = pgTable(
	"MarketplaceEvent",
	{
		id: pk(),
		eventType: txt("eventType"),
		surface: txt("surface"),
		sourceProductId: txtOpt("sourceProductId").references(() => Product.id),
		targetProductId: txtOpt("targetProductId").references(() => Product.id),
		geoPlaceId: txtOpt("geoPlaceId").references(() => GeoPlace.id),
		bookingId: txtOpt("bookingId").references(() => Booking.id),
		sessionId: txtOpt("sessionId"),
		metaJson: jsonb("metaJson"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("MarketplaceEvent_surface_created_idx").on(table.surface, table.createdAt),
		index("MarketplaceEvent_target_created_idx").on(table.targetProductId, table.createdAt),
		check(
			"MarketplaceEvent_eventType_check",
			sql`${table.eventType} in ('impression', 'click', 'booking_attributed')`
		),
	]
)

/** Private salida quote requests — no inventory hold until provider accepts. */
export const TourPrivateRequest = pgTable(
	"TourPrivateRequest",
	{
		id: pk(),
		productId: txt("productId").references(() => Product.id),
		variantId: txt("variantId").references(() => Variant.id),
		providerId: txt("providerId").references(() => Provider.id),
		userId: txtOpt("userId").references(() => User.id),
		departureDate: day("departureDate"),
		// A private request cannot be priced or accepted without the requested party.
		partyJson: jsonb("partyJson").notNull(),
		contactName: txt("contactName"),
		contactEmail: txt("contactEmail"),
		contactPhone: txtOpt("contactPhone"),
		message: txtOpt("message"),
		status: text("status").default("pending").notNull(),
		slaDueAt: ts("slaDueAt"),
		providerNote: txtOpt("providerNote"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("TourPrivateRequest_provider_status_idx").on(
			table.providerId,
			table.status,
			table.createdAt
		),
		index("TourPrivateRequest_product_idx").on(table.productId, table.departureDate),
		check(
			"TourPrivateRequest_status_check",
			sql`${table.status} in ('pending', 'accepted', 'declined', 'expired', 'cancelled')`
		),
	]
)

export const ProductContent = pgTable("ProductContent", {
	productId: text("productId")
		.primaryKey()
		.references(() => Product.id),
	description: txtOpt("description"),
	highlightsJson: jsonb("highlightsJson"),
	seoJson: jsonb("seoJson"),
	dataClass: text("dataClass").default("production").notNull(),
})

export const ProductLocation = pgTable("ProductLocation", {
	productId: text("productId")
		.primaryKey()
		.references(() => Product.id),
	address: txtOpt("address"),
	lat: real("lat"),
	lng: real("lng"),
})

export const Hotel = pgTable("Hotel", {
	productId: text("productId")
		.primaryKey()
		.references(() => Product.id),
	stars: intOpt("stars"),
	phone: txtOpt("phone"),
	email: txtOpt("email"),
	website: txtOpt("website"),
})

export const Tour = pgTable(
	"Tour",
	{
		productId: text("productId")
			.primaryKey()
			.references(() => Product.id),
		/** Explicit format; null remains unclassified. Existing migrated rows use contract 0. */
		experienceFormat: txtOpt("experienceFormat"),
		primaryActivityCategoryId: text("primaryActivityCategoryId").references(
			() => ProductCategory.id
		),
		activityContractVersion: intDefault("activityContractVersion", 1),
		classificationRevision: intDefault("classificationRevision", 0),
		formatContractVersion: intDefault("formatContractVersion", 1),
		duration: txtOpt("duration"),
		durationMinutes: intOpt("durationMinutes"),
		difficultyLevel: txtOpt("difficultyLevel"),
		meetingPointJson: jsonb("meetingPointJson"),
		itineraryJson: jsonb("itineraryJson"),
		safetyJson: jsonb("safetyJson"),
		guideJson: jsonb("guideJson"),
		includesJson: jsonb("includesJson"),
		excludesJson: jsonb("excludesJson"),
		pickupJson: jsonb("pickupJson"),
	},
	(table) => [
		check(
			"Tour_experienceFormat_check",
			sql`${table.experienceFormat} IS NULL OR ${table.experienceFormat} IN ('guided_tour', 'workshop', 'class', 'tasting')`
		),
		check(
			"Tour_formatContractVersion_check",
			sql`${table.formatContractVersion} IN (0, 1) AND (${table.formatContractVersion} = 1 OR ${table.experienceFormat} IS NULL)`
		),
		check(
			"Tour_activity_contract_check",
			sql`${table.activityContractVersion} IN (0, 1) AND (${table.activityContractVersion} = 1 OR ${table.primaryActivityCategoryId} IS NULL) AND ${table.classificationRevision} >= 0`
		),
		index("Tour_primaryActivity_idx").on(table.primaryActivityCategoryId),
		index("Tour_durationMinutes_idx").on(table.durationMinutes),
		index("Tour_difficultyLevel_idx").on(table.difficultyLevel),
	]
)

/** Distinct whole-home aggregate: beds are descriptive, never separate sellable stock. */
export const WholeHome = pgTable(
	"WholeHome",
	{
		productId: txt("productId")
			.primaryKey()
			.references(() => Product.id, { onDelete: "cascade" }),
		exclusiveUse: boolDefault("exclusiveUse", true),
		bedrooms: intDefault("bedrooms", 0),
		beds: intDefault("beds", 0),
		bathrooms: intDefault("bathrooms", 1),
		maxGuests: intDefault("maxGuests", 1),
		houseRulesJson: jsonb("houseRulesJson"),
		feesJson: jsonb("feesJson"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		check("WholeHome_exclusiveUse_check", sql`${table.exclusiveUse} = true`),
		check(
			"WholeHome_rooms_nonnegative_check",
			sql`${table.bedrooms} >= 0 AND ${table.beds} >= 0 AND ${table.bathrooms} >= 1`
		),
		check("WholeHome_maxGuests_check", sql`${table.maxGuests} BETWEEN 1 AND 30`),
	]
)

export const Package = pgTable("Package", {
	productId: text("productId")
		.primaryKey()
		.references(() => Product.id),
	days: intOpt("days"),
	nights: intOpt("nights"),
	itineraryJson: jsonb("itineraryJson"),
	includesJson: jsonb("includesJson"),
	excludesJson: jsonb("excludesJson"),
})

export const Limousine = pgTable("Limousine", {
	productId: text("productId")
		.primaryKey()
		.references(() => Product.id),
	vehicleProfileJson: jsonb("vehicleProfileJson"),
	pickupJson: jsonb("pickupJson"),
	dropoffJson: jsonb("dropoffJson"),
	passengerCapacity: intOpt("passengerCapacity"),
	luggageCapacity: intOpt("luggageCapacity"),
})

export const Variant = pgTable(
	"Variant",
	{
		id: pk(),
		productId: txt("productId").references(() => Product.id),
		name: txt("name"),
		description: txtOpt("description"),
		kind: txt("kind"),
		createdAt: ts("createdAt"),
		confirmationType: text("confirmationType").default("instant").notNull(),
		externalCode: txtOpt("externalCode"),
		/** Readiness lifecycle for this inventory unit; separate from its sale intent. */
		lifecycleState: text("lifecycleState").default("draft").notNull(),
		/** Explicit commercial intent. Effective sellability also requires price and inventory. */
		salesEnabled: boolDefault("salesEnabled", false),
		lifecycleValidationErrorsJson: jsonb("lifecycleValidationErrorsJson"),
		lifecycleEvaluatedAt: now("lifecycleEvaluatedAt"),
	},
	(table) => [
		index("Variant_product_sales_lifecycle_idx").on(
			table.productId,
			table.salesEnabled,
			table.lifecycleState
		),
		index("Variant_productId_kind_idx").on(table.productId, table.kind),
		check(
			"Variant_lifecycleState_check",
			sql`${table.lifecycleState} IN ('draft', 'ready', 'archived')`
		),
		check(
			"Variant_sales_requires_ready_check",
			sql`NOT ${table.salesEnabled} OR ${table.lifecycleState} = 'ready'`
		),
	]
)

/** Ordered gallery membership for a product. Image remains the stored asset. */
export const ProductImage = pgTable(
	"ProductImage",
	{
		productId: txt("productId").references(() => Product.id, { onDelete: "cascade" }),
		imageId: txt("imageId").references(() => Image.id, { onDelete: "cascade" }),
		sortOrder: intDefault("sortOrder", 0),
		isPrimary: boolDefault("isPrimary", false),
		createdAt: now("createdAt"),
	},
	(table) => [
		primaryKey({
			columns: [table.productId, table.imageId],
			name: "ProductImage_product_image_pk",
		}),
		uniqueIndex("ProductImage_imageId_unique").on(table.imageId),
		uniqueIndex("ProductImage_one_primary_product_unique")
			.on(table.productId)
			.where(sql`${table.isPrimary} = true`),
		index("ProductImage_product_sort_idx").on(table.productId, table.sortOrder, table.imageId),
		check("ProductImage_sortOrder_nonnegative", sql`${table.sortOrder} >= 0`),
	]
)

/** Ordered gallery membership for a sellable unit or tour departure variant. */
export const VariantImage = pgTable(
	"VariantImage",
	{
		variantId: txt("variantId").references(() => Variant.id, { onDelete: "cascade" }),
		imageId: txt("imageId").references(() => Image.id, { onDelete: "cascade" }),
		sortOrder: intDefault("sortOrder", 0),
		isPrimary: boolDefault("isPrimary", false),
		createdAt: now("createdAt"),
	},
	(table) => [
		primaryKey({
			columns: [table.variantId, table.imageId],
			name: "VariantImage_variant_image_pk",
		}),
		uniqueIndex("VariantImage_imageId_unique").on(table.imageId),
		uniqueIndex("VariantImage_one_primary_variant_unique")
			.on(table.variantId)
			.where(sql`${table.isPrimary} = true`),
		index("VariantImage_variant_sort_idx").on(table.variantId, table.sortOrder, table.imageId),
		check("VariantImage_sortOrder_nonnegative", sql`${table.sortOrder} >= 0`),
	]
)

export const InventoryResource = pgTable(
	"InventoryResource",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		variantId: txt("variantId").references(() => Variant.id),
		label: txt("label"),
		status: text("status").default("active").notNull(),
		externalCode: txtOpt("externalCode"),
		metadataJson: jsonb("metadataJson"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("InventoryResource_provider_variant_status_idx").on(
			table.providerId,
			table.variantId,
			table.status
		),
		uniqueIndex("InventoryResource_variant_label_unique").on(table.variantId, table.label),
	]
)

/** One physical dwelling maps to one sellable unit and one inventory resource. */
export const WholeHomeUnit = pgTable(
	"WholeHomeUnit",
	{
		variantId: txt("variantId")
			.primaryKey()
			.references(() => Variant.id, { onDelete: "restrict" }),
		productId: txt("productId").references(() => WholeHome.productId, { onDelete: "restrict" }),
		providerId: txt("providerId").references(() => Provider.id, { onDelete: "restrict" }),
		resourceId: txt("resourceId").references(() => InventoryResource.id, { onDelete: "restrict" }),
		physicalKey: txt("physicalKey"),
		unitCount: intDefault("unitCount", 1),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("WholeHomeUnit_product_unique").on(table.productId),
		uniqueIndex("WholeHomeUnit_resource_unique").on(table.resourceId),
		uniqueIndex("WholeHomeUnit_provider_physical_unique").on(table.providerId, table.physicalKey),
		check("WholeHomeUnit_unitCount_check", sql`${table.unitCount} = 1`),
	]
)

export const ProviderExternalCalendar = pgTable(
	"ProviderExternalCalendar",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		connectionId: txt("connectionId").references(() => ProviderIntegrationConnection.id, {
			onDelete: "cascade",
		}),
		variantId: txt("variantId").references(() => Variant.id),
		resourceId: txtOpt("resourceId").references(() => InventoryResource.id),
		name: txt("name"),
		feedUrlEncrypted: jsonb("feedUrlEncrypted").notNull(),
		feedUrlHost: txt("feedUrlHost"),
		feedUrlFingerprint: txt("feedUrlFingerprint"),
		/** Operational state of this individual inbound feed. */
		status: text("status").default("pending").notNull(),
		lastSyncAt: ts("lastSyncAt"),
		lastSyncStatus: txtOpt("lastSyncStatus"),
		lastError: txtOpt("lastError"),
		lastEventCount: intDefault("lastEventCount", 0),
		etag: txtOpt("etag"),
		lastModified: txtOpt("lastModified"),
		syncEnabled: boolDefault("syncEnabled", true),
		syncIntervalMinutes: intDefault("syncIntervalMinutes", 1440),
		nextSyncAt: now("nextSyncAt"),
		lastAutomaticSyncAt: ts("lastAutomaticSyncAt"),
		consecutiveFailures: intDefault("consecutiveFailures", 0),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderExternalCalendar_provider_status_idx").on(table.providerId, table.status),
		index("ProviderExternalCalendar_variant_status_idx").on(table.variantId, table.status),
		index("ProviderExternalCalendar_resource_status_idx").on(table.resourceId, table.status),
		index("ProviderExternalCalendar_due_sync_idx")
			.on(table.nextSyncAt, table.id)
			.where(sql`${table.syncEnabled} = true AND ${table.status} <> 'revoked'`),
		uniqueIndex("ProviderExternalCalendar_provider_variant_fingerprint_unique").on(
			table.providerId,
			table.variantId,
			table.feedUrlFingerprint
		),
		check(
			"ProviderExternalCalendar_status_check",
			sql`${table.status} IN ('pending', 'active', 'error', 'revoked')`
		),
	]
)

export const ProviderExternalCalendarEvent = pgTable(
	"ProviderExternalCalendarEvent",
	{
		id: pk(),
		calendarId: txt("calendarId").references(() => ProviderExternalCalendar.id, {
			onDelete: "cascade",
		}),
		providerId: txt("providerId").references(() => Provider.id),
		variantId: txt("variantId").references(() => Variant.id),
		resourceId: txtOpt("resourceId").references(() => InventoryResource.id),
		sourceKey: txt("sourceKey"),
		externalUid: txt("externalUid"),
		summary: txtOpt("summary"),
		startDate: day("startDate"),
		endDate: day("endDate"),
		sourceUpdatedAt: ts("sourceUpdatedAt"),
		fingerprint: txt("fingerprint"),
		isActive: boolDefault("isActive", true),
		firstSeenAt: now("firstSeenAt"),
		lastSeenAt: now("lastSeenAt"),
	},
	(table) => [
		uniqueIndex("ProviderExternalCalendarEvent_calendar_source_unique").on(
			table.calendarId,
			table.sourceKey
		),
		index("ProviderExternalCalendarEvent_variant_active_range_idx")
			.on(table.variantId, table.startDate, table.endDate)
			.where(sql`${table.isActive} = true`),
		index("ProviderExternalCalendarEvent_resource_active_range_idx")
			.on(table.resourceId, table.startDate, table.endDate)
			.where(sql`${table.isActive} = true AND ${table.resourceId} IS NOT NULL`),
		index("ProviderExternalCalendarEvent_calendar_active_idx").on(table.calendarId, table.isActive),
		index("ProviderExternalCalendarEvent_inactive_retention_idx")
			.on(table.lastSeenAt)
			.where(sql`${table.isActive} = false`),
		index("ProviderExternalCalendarEvent_ended_retention_idx").on(table.endDate),
	]
)

export const ProviderExternalCalendarConflict = pgTable(
	"ProviderExternalCalendarConflict",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		calendarId: txt("calendarId").references(() => ProviderExternalCalendar.id, {
			onDelete: "cascade",
		}),
		variantId: txt("variantId").references(() => Variant.id),
		resourceId: txtOpt("resourceId").references(() => InventoryResource.id),
		kind: txt("kind"),
		/** Host decision state for an operational overlap alert. */
		status: text("status").default("open").notNull(),
		dedupeKey: txt("dedupeKey"),
		startDate: day("startDate"),
		endDate: day("endDate"),
		title: txt("title"),
		description: txt("description"),
		actionLabel: txtOpt("actionLabel"),
		resolutionNote: txtOpt("resolutionNote"),
		actedAt: ts("actedAt"),
		actedBy: txtOpt("actedBy").references(() => User.id),
		firstSeenAt: now("firstSeenAt"),
		lastSeenAt: now("lastSeenAt"),
		metadataJson: jsonb("metadataJson"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("ProviderExternalCalendarConflict_calendar_dedupe_unique").on(
			table.calendarId,
			table.dedupeKey
		),
		index("ProviderExternalCalendarConflict_provider_status_idx").on(
			table.providerId,
			table.status,
			table.lastSeenAt
		),
		index("ProviderExternalCalendarConflict_calendar_status_idx").on(
			table.calendarId,
			table.status
		),
		check(
			"ProviderExternalCalendarConflict_status_check",
			sql`${table.status} IN ('open', 'accepted', 'ignored', 'resolved')`
		),
	]
)

export const ProviderExternalCalendarExport = pgTable(
	"ProviderExternalCalendarExport",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		variantId: txt("variantId").references(() => Variant.id),
		label: txt("label"),
		tokenHash: txt("tokenHash"),
		status: text("status").default("active").notNull(),
		lastDownloadedAt: ts("lastDownloadedAt"),
		downloadCount: intDefault("downloadCount", 0),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderExternalCalendarExport_provider_status_idx").on(table.providerId, table.status),
		index("ProviderExternalCalendarExport_variant_status_idx").on(table.variantId, table.status),
		uniqueIndex("ProviderExternalCalendarExport_token_unique").on(table.tokenHash),
		check(
			"ProviderExternalCalendarExport_status_check",
			sql`${table.status} IN ('active', 'revoked')`
		),
	]
)

export const VariantCapacity = pgTable("VariantCapacity", {
	variantId: text("variantId")
		.primaryKey()
		.references(() => Variant.id),
	minOccupancy: int("minOccupancy"),
	maxOccupancy: int("maxOccupancy"),
	maxAdults: intOpt("maxAdults"),
	maxChildren: intOpt("maxChildren"),
})

export const VariantRoomProfile = pgTable(
	"VariantRoomProfile",
	{
		variantId: text("variantId")
			.primaryKey()
			.references(() => Variant.id),
		roomTypeId: txtOpt("roomTypeId").references(() => RoomType.id),
		sizeM2: intOpt("sizeM2"),
		viewType: txtOpt("viewType"),
		bathroomCount: intOpt("bathroomCount"),
		bathroomType: txtOpt("bathroomType"),
		hasBalcony: boolOpt("hasBalcony"),
		guestFacingNotes: txtOpt("guestFacingNotes"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [index("VariantRoomProfile_roomTypeId_idx").on(table.roomTypeId)]
)

/** One row per tour_slot Variant: clock time + pax + language + booking mode. */
export const TourSlotProfile = pgTable(
	"TourSlotProfile",
	{
		variantId: text("variantId")
			.primaryKey()
			.references(() => Variant.id),
		departureTime: txt("departureTime"),
		/** Optional override of Tour.durationMinutes for this reusable option. */
		durationMinutes: intOpt("durationMinutes"),
		maxPax: int("maxPax"),
		languageCode: txt("languageCode"),
		bookingMode: text("bookingMode").notNull().default("shared"),
		meetingPointOverrideJson: jsonb("meetingPointOverrideJson"),
		isActive: boolDefault("isActive", true),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("TourSlotProfile_departureTime_idx").on(table.departureTime),
		index("TourSlotProfile_languageCode_idx").on(table.languageCode),
		index("TourSlotProfile_bookingMode_idx").on(table.bookingMode),
		check("TourSlotProfile_bookingMode_check", sql`${table.bookingMode} in ('shared', 'private')`),
		check("TourSlotProfile_maxPax_check", sql`${table.maxPax} >= 1`),
	]
)

/**
 * Date-specific operational metadata for a reusable tour_slot. Sellability remains
 * exclusively in DailyInventory; this row never owns capacity or pricing.
 */
export const TourDepartureInstance = pgTable(
	"TourDepartureInstance",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		variantId: txt("variantId").references(() => Variant.id),
		date: day("date"),
		departureTimeOverride: txtOpt("departureTimeOverride"),
		meetingPointOverrideJson: jsonb("meetingPointOverrideJson"),
		notes: txtOpt("notes"),
		isCancelled: boolDefault("isCancelled", false),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("TourDepartureInstance_variant_date_unique").on(table.variantId, table.date),
		index("TourDepartureInstance_provider_date_idx").on(table.providerId, table.date),
	]
)

/** Provider-owned operational resources. They are not inventory and cannot be sold. */
export const TourOperationalResource = pgTable(
	"TourOperationalResource",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		userId: txtOpt("userId").references(() => User.id),
		type: txt("type"), // guide | driver | vehicle | pickup_coordinator | service_operator
		name: txt("name"),
		status: text("status").default("active").notNull(),
		languagesJson: jsonb("languagesJson"),
		capacity: intOpt("capacity"),
		credentialsJson: jsonb("credentialsJson"),
		declarationJson: jsonb("declarationJson"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("TourOperationalResource_provider_type_status_idx").on(
			table.providerId,
			table.type,
			table.status
		),
		check(
			"TourOperationalResource_declaration_check",
			sql`(${table.declarationJson} IS NULL AND ${table.type} <> 'service_operator') OR ((jsonb_typeof(${table.declarationJson}) = 'object' AND ${table.declarationJson}->>'country' ~ '^[A-Z]{2}$') IS TRUE)`
		),
	]
)

/** Product-scoped compliance declaration. Empty fields deliberately mean review is required. */
export const TourComplianceContext = pgTable(
	"TourComplianceContext",
	{
		productId: txt("productId")
			.primaryKey()
			.references(() => Product.id, { onDelete: "cascade" }),
		providerId: txt("providerId").references(() => Provider.id, { onDelete: "cascade" }),
		operatingRole: txtOpt("operatingRole"),
		activityClassesJson: jsonb("activityClassesJson"),
		operationJson: jsonb("operationJson"),
		revision: integer("revision").notNull().default(0),
		jurisdictionCode: txtOpt("jurisdictionCode"),
		jurisdictionCodes: jsonb("jurisdictionCodes").$type<string[]>(),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("TourComplianceContext_provider_idx").on(table.providerId),
		check("TourComplianceContext_revision_check", sql`${table.revision} >= 0`),
		check(
			"TourComplianceContext_operation_check",
			sql`${table.operationJson} IS NULL OR ((jsonb_typeof(${table.operationJson}) = 'object' AND ${table.operationJson}->>'version' = '2' AND ${table.operationJson}->>'executionMode' IN ('self', 'team', 'external') AND jsonb_typeof(${table.operationJson}->'transportServices') = 'array' AND jsonb_typeof(${table.operationJson}->'resourceIds') = 'array' AND jsonb_typeof(${table.operationJson}->'guidingService') = 'boolean' AND jsonb_typeof(${table.operationJson}->'waterActivity') = 'boolean' AND jsonb_typeof(${table.operationJson}->'airActivity') = 'boolean' AND ${table.operationJson}->>'foodHandling' IN ('none', 'visit', 'serve', 'prepare')) IS TRUE)`
		),
		check(
			"TourComplianceContext_territories_check",
			sql`${table.jurisdictionCodes} IS NULL OR (jsonb_typeof(${table.jurisdictionCodes}) = 'array' AND jsonb_array_length(${table.jurisdictionCodes}) BETWEEN 1 AND 100)`
		),
		check(
			"TourComplianceContext_operatingRole_check",
			sql`${table.operatingRole} IS NULL OR ${table.operatingRole} IN ('operator', 'guide', 'intermediary')`
		),
	]
)

/** One evidence document can cover several products, territories, activities or resources. */
export const ProviderDocumentScope = pgTable(
	"ProviderDocumentScope",
	{
		id: pk(),
		documentId: txt("documentId").references(() => ProviderDocument.id, { onDelete: "cascade" }),
		providerId: txt("providerId").references(() => Provider.id, { onDelete: "cascade" }),
		scopeType: txt("scopeType"),
		productId: txtOpt("productId").references(() => Product.id, { onDelete: "cascade" }),
		resourceId: txtOpt("resourceId").references(() => TourOperationalResource.id, {
			onDelete: "cascade",
		}),
		/** Canonical GeoPlace ID; the column name is retained to avoid parallel scope fields. */
		territoryCode: txtOpt("territoryCode").references(() => GeoPlace.id),
		territoryLabel: txtOpt("territoryLabel"),
		activityClass: txtOpt("activityClass"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("ProviderDocumentScope_document_idx").on(table.documentId),
		index("ProviderDocumentScope_provider_product_idx").on(table.providerId, table.productId),
		index("ProviderDocumentScope_provider_territory_idx").on(table.providerId, table.territoryCode),
		check(
			"ProviderDocumentScope_type_check",
			sql`${table.scopeType} IN ('product', 'resource', 'territory', 'activity')`
		),
		check(
			"ProviderDocumentScope_payload_check",
			sql`(
				(${table.scopeType} = 'product' AND ${table.productId} IS NOT NULL AND ${table.resourceId} IS NULL AND ${table.territoryCode} IS NULL AND ${table.activityClass} IS NULL)
				OR (${table.scopeType} = 'resource' AND ${table.resourceId} IS NOT NULL AND ${table.productId} IS NULL AND ${table.territoryCode} IS NULL AND ${table.activityClass} IS NULL)
				OR (${table.scopeType} = 'territory' AND ${table.territoryCode} IS NOT NULL AND ${table.productId} IS NULL AND ${table.resourceId} IS NULL AND ${table.activityClass} IS NULL)
				OR (${table.scopeType} = 'activity' AND ${table.activityClass} IS NOT NULL AND ${table.productId} IS NULL AND ${table.resourceId} IS NULL AND ${table.territoryCode} IS NULL)
			)`
		),
	]
)

/** Effective resource assignment at the variant + date operational grain. */
export const TourResourceAssignment = pgTable(
	"TourResourceAssignment",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		variantId: txt("variantId").references(() => Variant.id),
		date: day("date"),
		resourceId: txt("resourceId").references(() => TourOperationalResource.id),
		role: txt("role"), // lead_guide | vehicle | pickup
		status: text("status").default("assigned").notNull(),
		assignedBy: txtOpt("assignedBy").references(() => User.id),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("TourResourceAssignment_variant_date_role_unique").on(
			table.variantId,
			table.date,
			table.role
		),
		uniqueIndex("TourResourceAssignment_resource_date_unique").on(table.resourceId, table.date),
	]
)

/** Age-band / ticket types for a tour product (Viator-style adult|child|infant|custom). */
export const TourTicketType = pgTable(
	"TourTicketType",
	{
		id: pk(),
		productId: txt("productId").references(() => Product.id),
		code: txt("code"),
		label: txt("label"),
		minAge: intOpt("minAge"),
		maxAge: intOpt("maxAge"),
		sortOrder: intDefault("sortOrder", 0),
		isActive: boolDefault("isActive", true),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("TourTicketType_product_code_unique").on(table.productId, table.code),
		index("TourTicketType_productId_idx").on(table.productId),
		check(
			"TourTicketType_code_check",
			sql`${table.code} in ('adult', 'child', 'infant', 'custom')`
		),
	]
)

/** Questions collected from the lead traveler before confirming a Tour booking. */
export const TourBookingQuestion = pgTable(
	"TourBookingQuestion",
	{
		id: pk(),
		productId: txt("productId").references(() => Product.id),
		code: txt("code"),
		label: txt("label"),
		isRequired: boolDefault("isRequired", false),
		sortOrder: intDefault("sortOrder", 0),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [index("TourBookingQuestion_product_sort_idx").on(table.productId, table.sortOrder)]
)

export const VariantRoomBed = pgTable(
	"VariantRoomBed",
	{
		id: pk(),
		variantId: txt("variantId").references(() => Variant.id),
		bedType: txt("bedType"),
		count: intDefault("count", 1),
		roomLabel: txtOpt("roomLabel"),
		sortOrder: intDefault("sortOrder", 0),
	},
	(table) => [index("VariantRoomBed_variantId_idx").on(table.variantId)]
)

export const VariantRoomAmenity = pgTable(
	"VariantRoomAmenity",
	{
		id: pk(),
		variantId: txt("variantId").references(() => Variant.id),
		amenityId: txt("amenityId").references(() => AmenityRoom.id),
		isAvailable: boolDefault("isAvailable", true),
		notes: txtOpt("notes"),
	},
	(table) => [
		uniqueIndex("VariantRoomAmenity_variantId_amenityId_unique").on(
			table.variantId,
			table.amenityId
		),
	]
)

export const ProductService = pgTable(
	"ProductService",
	{
		id: pk(),
		productId: txt("productId").references(() => Product.id),
		/** Versioned code from the canonical service registry. */
		serviceId: txt("serviceId"),
		price: amountOpt("price"),
		currency: txtOpt("currency"),
		priceUnit: txtOpt("priceUnit"),
		appliesTo: text("appliesTo").default("both").notNull(),
		notes: txtOpt("notes"),
	},
	(table) => [
		uniqueIndex("ProductService_productId_serviceId_unique").on(table.productId, table.serviceId),
	]
)

export const ProductServiceAttribute = pgTable(
	"ProductServiceAttribute",
	{
		id: pk(),
		productServiceId: txt("productServiceId").references(() => ProductService.id),
		key: txt("key"),
		value: txt("value"),
	},
	(table) => [
		index("ProductServiceAttribute_productServiceId_key_idx").on(table.productServiceId, table.key),
	]
)

export const PolicyGroup = pgTable(
	"PolicyGroup",
	{
		id: pk(),
		category: txt("category"),
		ownerProviderId: txt("ownerProviderId").references(() => Provider.id),
	},
	(table) => [
		index("PolicyGroup_ownerProviderId_category_idx").on(table.ownerProviderId, table.category),
	]
)

export const Policy = pgTable(
	"Policy",
	{
		id: pk(),
		groupId: txt("groupId").references(() => PolicyGroup.id),
		description: txt("description"),
		version: int("version"),
		status: text("status").default("draft").notNull(),
		policyPresetKey: txtOpt("policyPresetKey"),
		stayLengthType: txtOpt("stayLengthType"),
		gracePeriod: intOpt("gracePeriod"),
		refundBasis: txtOpt("refundBasis"),
		payoutBasis: txtOpt("payoutBasis"),
		localTimezone: txtOpt("localTimezone"),
		effectiveFrom: dayOpt("effectiveFrom"),
		effectiveTo: dayOpt("effectiveTo"),
	},
	(table) => [
		uniqueIndex("Policy_groupId_version_unique").on(table.groupId, table.version),
		index("Policy_groupId_status_version_idx").on(table.groupId, table.status, table.version),
		index("Policy_groupId_status_effective_range_idx").on(
			table.groupId,
			table.status,
			table.effectiveFrom,
			table.effectiveTo
		),
		index("Policy_groupId_preset_status_idx").on(
			table.groupId,
			table.policyPresetKey,
			table.status
		),
	]
)

export const PolicyAssignment = pgTable(
	"PolicyAssignment",
	{
		id: pk(),
		policyGroupId: txt("policyGroupId").references(() => PolicyGroup.id),
		category: txt("category"),
		scope: txt("scope"),
		productTargetId: txtOpt("productTargetId").references(() => Product.id),
		variantTargetId: txtOpt("variantTargetId").references(() => Variant.id),
		ratePlanTargetId: txtOpt("ratePlanTargetId").references(() => RatePlan.id),
		/** Read model for scope-chain queries; PostgreSQL derives it from the typed target. */
		scopeId: txtOpt("scopeId").generatedAlwaysAs(
			sql`coalesce("productTargetId", "variantTargetId", "ratePlanTargetId")`
		),
		channel: txtOpt("channel"),
		effectiveFrom: dayOpt("effectiveFrom"),
		effectiveTo: dayOpt("effectiveTo"),
		isActive: boolDefault("isActive", true),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("PolicyAssignment_scope_resolution_idx").on(
			table.scope,
			table.scopeId,
			table.category,
			table.channel,
			table.isActive
		),
		index("PolicyAssignment_scope_active_range_idx").on(
			table.scope,
			table.scopeId,
			table.category,
			table.isActive,
			table.effectiveFrom,
			table.effectiveTo
		),
		index("PolicyAssignment_effective_range_idx").on(table.effectiveFrom, table.effectiveTo),
		index("PolicyAssignment_group_active_idx").on(table.policyGroupId, table.isActive),
		check(
			"PolicyAssignment_typed_target_check",
			sql`(
				(${table.scope} = 'product' AND ${table.productTargetId} IS NOT NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'variant' AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NOT NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'rate_plan' AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NOT NULL)
			)`
		),
	]
)

export const CancellationTier = pgTable(
	"CancellationTier",
	{
		id: pk(),
		policyId: txt("policyId").references(() => Policy.id),
		daysBeforeArrival: int("daysBeforeArrival"),
		/** When set, this lead-time (hours before departure) prevails over daysBeforeArrival. */
		hoursBeforeDeparture: intOpt("hoursBeforeDeparture"),
		penaltyType: text("penaltyType").default("percentage").notNull(),
		penaltyAmount: amountOpt("penaltyAmount"),
	},
	(table) => [
		uniqueIndex("CancellationTier_policyId_leadHours_unique").on(
			table.policyId,
			sql`coalesce(${table.hoursBeforeDeparture}, ${table.daysBeforeArrival}::bigint * 24)`
		),
		index("CancellationTier_hoursBeforeDeparture_idx").on(table.hoursBeforeDeparture),
	]
)

export const PolicyRule = pgTable(
	"PolicyRule",
	{
		id: pk(),
		policyId: txt("policyId").references(() => Policy.id),
		ruleKey: txt("ruleKey"),
		ruleValue: jsonb("ruleValue"),
	},
	(table) => [uniqueIndex("PolicyRule_policyId_ruleKey_unique").on(table.policyId, table.ruleKey)]
)

export const PolicyExceptionRule = pgTable(
	"PolicyExceptionRule",
	{
		id: pk(),
		type: txt("type"),
		scope: text("scope").default("global").notNull(),
		productTargetId: txtOpt("productTargetId").references(() => Product.id),
		variantTargetId: txtOpt("variantTargetId").references(() => Variant.id),
		ratePlanTargetId: txtOpt("ratePlanTargetId").references(() => RatePlan.id),
		/** Compatibility projection for policy resolution; never writable state. */
		scopeId: txtOpt("scopeId").generatedAlwaysAs(
			sql`coalesce("productTargetId", "variantTargetId", "ratePlanTargetId")`
		),
		category: txtOpt("category"),
		priority: intDefault("priority", 100),
		isActive: boolDefault("isActive", true),
		effectiveFrom: dayOpt("effectiveFrom"),
		effectiveTo: dayOpt("effectiveTo"),
		reason: txtOpt("reason"),
		actionJson: jsonb("actionJson").notNull(),
		createdAt: now("createdAt"),
		createdBy: txtOpt("createdBy").references(() => User.id),
	},
	(table) => [
		index("PolicyExceptionRule_context_type_active_idx").on(
			table.scope,
			table.scopeId,
			table.category,
			table.type,
			table.isActive
		),
		index("PolicyExceptionRule_context_priority_idx").on(
			table.scope,
			table.scopeId,
			table.isActive,
			table.priority
		),
		index("PolicyExceptionRule_category_active_idx").on(table.category, table.isActive),
		index("PolicyExceptionRule_effective_range_idx").on(table.effectiveFrom, table.effectiveTo),
		check(
			"PolicyExceptionRule_typed_target_check",
			sql`(
				(${table.scope} = 'global' AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'product' AND ${table.productTargetId} IS NOT NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'variant' AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NOT NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'rate_plan' AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NOT NULL)
			)`
		),
		check(
			"PolicyExceptionRule_category_check",
			sql`${table.category} IS NULL OR ${table.category} IN ('Cancellation', 'Payment', 'CheckIn', 'NoShow')`
		),
		check(
			"PolicyExceptionRule_effective_range_check",
			sql`${table.effectiveFrom} IS NULL OR ${table.effectiveTo} IS NULL OR ${table.effectiveFrom} <= ${table.effectiveTo}`
		),
	]
)

export const PolicyAuditLog = pgTable(
	"PolicyAuditLog",
	{
		id: pk(),
		eventType: txt("eventType"),
		actorUserId: txtOpt("actorUserId").references(() => User.id),
		policyId: txtOpt("policyId").references(() => Policy.id),
		policyGroupId: txtOpt("policyGroupId").references(() => PolicyGroup.id),
		assignmentId: txtOpt("assignmentId").references(() => PolicyAssignment.id),
		scope: txtOpt("scope"),
		scopeId: txtOpt("scopeId"),
		channel: txtOpt("channel"),
		beforeJson: jsonb("beforeJson"),
		afterJson: jsonb("afterJson"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("PolicyAuditLog_event_created_idx").on(table.eventType, table.createdAt),
		index("PolicyAuditLog_policyGroupId_idx").on(table.policyGroupId),
		index("PolicyAuditLog_scope_scopeId_idx").on(table.scope, table.scopeId),
	]
)

export const RatePlanConditionState = pgTable(
	"RatePlanConditionState",
	{
		id: pk(),
		ratePlanId: txt("ratePlanId").references(() => RatePlan.id),
		providerId: txt("providerId").references(() => Provider.id),
		productId: txt("productId").references(() => Product.id),
		variantId: txt("variantId").references(() => Variant.id),
		channel: text("channel").default("web").notNull(),
		totalCategories: intDefault("totalCategories", 0),
		coveredCategories: intDefault("coveredCategories", 0),
		missingCategoriesJson: jsonb("missingCategoriesJson").notNull(),
		conditionsComplete: boolDefault("conditionsComplete", false),
		summary: txt("summary"),
		policyCoverageUpdatedAt: now("policyCoverageUpdatedAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("RatePlanConditionState_ratePlan_channel_unique").on(
			table.ratePlanId,
			table.channel
		),
		index("RatePlanConditionState_provider_updated_idx").on(table.providerId, table.updatedAt),
		index("RatePlanConditionState_product_idx").on(table.productId),
		index("RatePlanConditionState_variant_idx").on(table.variantId),
		index("RatePlanConditionState_complete_idx").on(table.conditionsComplete),
	]
)

export const VariantInventoryConfig = pgTable("VariantInventoryConfig", {
	variantId: text("variantId")
		.primaryKey()
		.references(() => Variant.id),
	defaultTotalUnits: int("defaultTotalUnits"),
	horizonDays: intDefault("horizonDays", 365),
	createdAt: now("createdAt"),
})

export const TourInventoryIncident = pgTable(
	"TourInventoryIncident",
	{
		variantId: txt("variantId").references(() => Variant.id),
		departureDate: day("departureDate"),
		attempts: intDefault("attempts", 1),
		lastSeenAt: now("lastSeenAt"),
	},
	(table) => [
		uniqueIndex("TourInventoryIncident_variantId_departureDate_unique").on(
			table.variantId,
			table.departureDate
		),
		check("TourInventoryIncident_attempts_check", sql`${table.attempts} > 0`),
	]
).enableRLS()

export const DailyInventory = pgTable(
	"DailyInventory",
	{
		id: pk(),
		variantId: txt("variantId").references(() => Variant.id),
		date: day("date"),
		totalInventory: int("totalInventory"),
		reservedCount: intDefault("reservedCount", 0),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [uniqueIndex("DailyInventory_variantId_date_unique").on(table.variantId, table.date)]
)

export const EffectiveAvailability = pgTable(
	"EffectiveAvailability",
	{
		id: pk(),
		variantId: txt("variantId").references(() => Variant.id),
		date: day("date"),
		totalUnits: intDefault("totalUnits", 0),
		heldUnits: intDefault("heldUnits", 0),
		bookedUnits: intDefault("bookedUnits", 0),
		externalBlockedUnits: intDefault("externalBlockedUnits", 0),
		availableUnits: intDefault("availableUnits", 0),
		computedAt: tsReq("computedAt"),
	},
	(table) => [
		uniqueIndex("EffectiveAvailability_variantId_date_unique").on(table.variantId, table.date),
	]
)

export const SearchUnitView = pgTable(
	"SearchUnitView",
	{
		id: pk(),
		variantId: txt("variantId").references(() => Variant.id),
		productId: txt("productId").references(() => Product.id),
		ratePlanId: txt("ratePlanId").references(() => RatePlan.id),
		date: day("date"),
		occupancyKey: txt("occupancyKey"),
		totalGuests: int("totalGuests"),
		hasAvailability: boolDefault("hasAvailability", false),
		hasPrice: boolDefault("hasPrice", false),
		isAvailable: boolDefault("isAvailable", false),
		availableUnits: intDefault("availableUnits", 0),
		pricePerNight: amountOpt("pricePerNight"),
		currency: text("currency").default("USD").notNull(),
		primaryBlocker: txtOpt("primaryBlocker"),
		minStay: intOpt("minStay"),
		maxStay: intOpt("maxStay"),
		minLeadTime: intOpt("minLeadTime"),
		maxLeadTime: intOpt("maxLeadTime"),
		cta: boolDefault("cta", false),
		ctd: boolDefault("ctd", false),
		computedAt: now("computedAt"),
		sourceVersion: txt("sourceVersion"),
	},
	(table) => [
		uniqueIndex("SearchUnitView_variant_rate_date_occupancy_unique").on(
			table.variantId,
			table.ratePlanId,
			table.date,
			table.occupancyKey
		),
		index("SearchUnitView_product_date_occupancy_idx").on(
			table.productId,
			table.date,
			table.occupancyKey
		),
		index("SearchUnitView_variant_date_idx").on(table.variantId, table.date),
		index("SearchUnitView_blocker_price_idx").on(table.primaryBlocker, table.pricePerNight),
	]
)

export const SearchMaterializationLog = pgTable(
	"SearchMaterializationLog",
	{
		id: pk(),
		runId: txt("runId"),
		trigger: txt("trigger"),
		status: txt("status"),
		variantId: txtOpt("variantId"),
		productId: txtOpt("productId"),
		fromDate: dayOpt("fromDate"),
		toDate: dayOpt("toDate"),
		horizonDays: intOpt("horizonDays"),
		currency: txtOpt("currency"),
		variantsScanned: intDefault("variantsScanned", 0),
		rowsMaterialized: intDefault("rowsMaterialized", 0),
		purgedRows: intDefault("purgedRows", 0),
		durationMs: intOpt("durationMs"),
		errorMessage: txtOpt("errorMessage"),
		metadataJson: jsonb("metadataJson"),
		startedAt: now("startedAt"),
		finishedAt: ts("finishedAt"),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("SearchMaterializationLog_run_unique").on(table.runId),
		index("SearchMaterializationLog_status_created_idx").on(table.status, table.createdAt),
		index("SearchMaterializationLog_started_idx").on(table.startedAt),
		index("SearchMaterializationLog_variant_started_idx").on(table.variantId, table.startedAt),
		index("SearchMaterializationLog_product_started_idx").on(table.productId, table.startedAt),
	]
)

export const RatePlan = pgTable(
	"RatePlan",
	{
		id: pk(),
		variantId: txt("variantId").references(() => Variant.id),
		name: txt("name"),
		description: txtOpt("description"),
		isDefault: boolDefault("isDefault", false),
		isActive: boolDefault("isActive", true),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("RatePlan_variantId_isActive_idx").on(table.variantId, table.isActive),
		index("RatePlan_variantId_isDefault_isActive_idx").on(
			table.variantId,
			table.isDefault,
			table.isActive
		),
	]
)

export const RatePlanOccupancyPolicy = pgTable(
	"RatePlanOccupancyPolicy",
	{
		id: pk(),
		ratePlanId: txt("ratePlanId").references(() => RatePlan.id),
		baseAmount: amount("baseAmount"),
		baseCurrency: text("baseCurrency").default("USD").notNull(),
		baseAdults: int("baseAdults"),
		baseChildren: int("baseChildren"),
		extraAdultMode: txt("extraAdultMode"),
		extraAdultValue: amount("extraAdultValue"),
		childMode: txt("childMode"),
		childValue: amount("childValue"),
		currency: txt("currency"),
		effectiveFrom: tsReq("effectiveFrom"),
		effectiveTo: tsReq("effectiveTo"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("RatePlanOccupancyPolicy_ratePlan_effective_idx").on(
			table.ratePlanId,
			table.effectiveFrom,
			table.effectiveTo
		),
		index("RatePlanOccupancyPolicy_ratePlan_current_idx").on(
			table.ratePlanId,
			table.effectiveFrom,
			table.id,
			table.effectiveTo
		),
	]
)

export const CommercialRuleSet = pgTable(
	"CommercialRuleSet",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		name: txt("name"),
		description: txtOpt("description"),
		color: txtOpt("color"),
		status: text("status").default("active").notNull(),
		priority: intDefault("priority", 100),
		dateFrom: dayOpt("dateFrom"),
		dateTo: dayOpt("dateTo"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
		archivedAt: ts("archivedAt"),
	},
	(table) => [
		index("CommercialRuleSet_provider_status_idx").on(table.providerId, table.status),
		index("CommercialRuleSet_provider_date_range_idx").on(
			table.providerId,
			table.dateFrom,
			table.dateTo
		),
	]
)

export const CommercialRule = pgTable(
	"CommercialRule",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		ruleSetId: txt("ruleSetId").references(() => CommercialRuleSet.id),
		category: txt("category"),
		type: txt("type"),
		name: txtOpt("name"),
		value: amountOpt("value"),
		configJson: jsonb("configJson"),
		/** Durable write identity for retry-safe command processing. */
		idempotencyKey: txtOpt("idempotencyKey"),
		/** SHA-256 of the canonical create command paired with idempotencyKey. */
		idempotencyPayloadHash: txtOpt("idempotencyPayloadHash"),
		priority: intDefault("priority", 100),
		isActive: boolDefault("isActive", true),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("CommercialRule_provider_category_type_idx").on(
			table.providerId,
			table.category,
			table.type
		),
		index("CommercialRule_ruleSetId_isActive_idx").on(table.ruleSetId, table.isActive),
		uniqueIndex("CommercialRule_provider_idempotency_unique")
			.on(table.providerId, table.idempotencyKey)
			.where(sql`${table.idempotencyKey} IS NOT NULL`),
		check(
			"CommercialRule_idempotency_pair_check",
			sql`(
				(${table.idempotencyKey} IS NULL AND ${table.idempotencyPayloadHash} IS NULL)
				OR (
					${table.idempotencyKey} IS NOT NULL
					AND ${table.providerId} IS NOT NULL
					AND length(trim(${table.idempotencyKey})) > 0
					AND ${table.idempotencyPayloadHash} ~ '^[a-f0-9]{64}$'
				)
			)`
		),
	]
)

export const CommercialRuleApplication = pgTable(
	"CommercialRuleApplication",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		ruleSetId: txt("ruleSetId").references(() => CommercialRuleSet.id),
		ruleId: txt("ruleId").references(() => CommercialRule.id),
		scope: txt("scope"),
		productTargetId: txtOpt("productTargetId").references(() => Product.id),
		variantTargetId: txtOpt("variantTargetId").references(() => Variant.id),
		ratePlanTargetId: txtOpt("ratePlanTargetId").references(() => RatePlan.id),
		/** Read model for rule resolution; its value cannot diverge from the typed target. */
		scopeId: txtOpt("scopeId").generatedAlwaysAs(
			sql`coalesce("productTargetId", "variantTargetId", "ratePlanTargetId")`
		),
		startDate: dayOpt("startDate"),
		endDate: dayOpt("endDate"),
		validDays: jsonb("validDays"),
		channel: txtOpt("channel"),
		isActive: boolDefault("isActive", true),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("CommercialRuleApplication_provider_scope_active_idx").on(
			table.providerId,
			table.scope,
			table.scopeId,
			table.isActive
		),
		index("CommercialRuleApplication_rule_scope_idx").on(table.ruleId, table.scope, table.scopeId),
		index("CommercialRuleApplication_ruleSet_active_idx").on(table.ruleSetId, table.isActive),
		check(
			"CommercialRuleApplication_typed_target_check",
			sql`(
				(${table.scope} = 'product' AND ${table.productTargetId} IS NOT NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'variant' AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NOT NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'rate_plan' AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NOT NULL)
			)`
		),
	]
)

/** Durable queue for immutable, provider-scoped bulk pricing commands. */
export const PricingBulkOperationJob = pgTable(
	"PricingBulkOperationJob",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		requestedByUserId: txt("requestedByUserId").references(() => User.id),
		idempotencyKey: txt("idempotencyKey"),
		payloadHash: txt("payloadHash"),
		operationType: txt("operationType"),
		commandJson: jsonb("commandJson").notNull(),
		status: text("status").default("queued").notNull(),
		totalItems: intDefault("totalItems", 0),
		pendingItems: intDefault("pendingItems", 0),
		runningItems: intDefault("runningItems", 0),
		completedItems: intDefault("completedItems", 0),
		succeededItems: intDefault("succeededItems", 0),
		failedItems: intDefault("failedItems", 0),
		skippedItems: intDefault("skippedItems", 0),
		cancelledItems: intDefault("cancelledItems", 0),
		attempts: intDefault("attempts", 0),
		maxAttempts: intDefault("maxAttempts", 3),
		runAfter: now("runAfter"),
		lockedAt: ts("lockedAt"),
		lockedBy: txtOpt("lockedBy"),
		finalizationAttempts: intDefault("finalizationAttempts", 0),
		finalizationMaxAttempts: intDefault("finalizationMaxAttempts", 5),
		finalizationErrorCode: txtOpt("finalizationErrorCode"),
		finalizationErrorDetail: txtOpt("finalizationErrorDetail"),
		finalizationStartedAt: ts("finalizationStartedAt"),
		finalizationFinishedAt: ts("finalizationFinishedAt"),
		materializationCompletedAt: ts("materializationCompletedAt"),
		cacheInvalidationCompletedAt: ts("cacheInvalidationCompletedAt"),
		ariEnqueueCompletedAt: ts("ariEnqueueCompletedAt"),
		finalizationResultJson: jsonb("finalizationResultJson"),
		requiresAttentionAt: ts("requiresAttentionAt"),
		finalErrorCode: txtOpt("finalErrorCode"),
		finalErrorDetail: txtOpt("finalErrorDetail"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
		startedAt: ts("startedAt"),
		finishedAt: ts("finishedAt"),
	},
	(table) => [
		uniqueIndex("PricingBulkOperationJob_provider_idempotency_unique").on(
			table.providerId,
			table.idempotencyKey
		),
		index("PricingBulkOperationJob_claim_due_idx")
			.on(table.runAfter, table.createdAt, table.providerId)
			.where(sql`${table.status} = 'queued'`),
		index("PricingBulkOperationJob_finalization_due_idx")
			.on(table.runAfter, table.createdAt)
			.where(sql`${table.status} = 'finalizing' AND ${table.lockedBy} IS NULL`),
		index("PricingBulkOperationJob_provider_status_idx").on(
			table.providerId,
			table.status,
			table.runAfter
		),
		index("PricingBulkOperationJob_requires_attention_idx")
			.on(table.providerId, table.requiresAttentionAt)
			.where(sql`${table.status} = 'requires_attention'`),
		index("PricingBulkOperationJob_terminal_retention_idx")
			.on(table.status, table.finishedAt)
			.where(
				sql`${table.status} IN ('succeeded', 'partial', 'failed', 'cancelled') AND ${table.finishedAt} IS NOT NULL`
			),
		check(
			"PricingBulkOperationJob_status_check",
			sql`${table.status} IN ('queued', 'running', 'finalizing', 'succeeded', 'partial', 'failed', 'requires_attention', 'cancelled')`
		),
		check(
			"PricingBulkOperationJob_operationType_check",
			sql`${table.operationType} IN ('create_pricing_rule', 'preview_pricing_rule')`
		),
		check(
			"PricingBulkOperationJob_idempotencyKey_not_blank",
			sql`length(trim(${table.idempotencyKey})) > 0`
		),
		check(
			"PricingBulkOperationJob_payloadHash_sha256_check",
			sql`${table.payloadHash} ~ '^[a-f0-9]{64}$'`
		),
		check(
			"PricingBulkOperationJob_attempts_check",
			sql`${table.attempts} >= 0 AND ${table.maxAttempts} > 0 AND ${table.attempts} <= ${table.maxAttempts}`
		),
		check(
			"PricingBulkOperationJob_finalizationAttempts_check",
			sql`${table.finalizationAttempts} >= 0 AND ${table.finalizationMaxAttempts} > 0 AND ${table.finalizationAttempts} <= ${table.finalizationMaxAttempts}`
		),
		check(
			"PricingBulkOperationJob_progress_nonnegative_check",
			sql`${table.totalItems} >= 0 AND ${table.pendingItems} >= 0 AND ${table.runningItems} >= 0 AND ${table.completedItems} >= 0 AND ${table.succeededItems} >= 0 AND ${table.failedItems} >= 0 AND ${table.skippedItems} >= 0 AND ${table.cancelledItems} >= 0`
		),
		check(
			"PricingBulkOperationJob_progress_balance_check",
			sql`${table.completedItems} = ${table.succeededItems} + ${table.failedItems} + ${table.skippedItems} + ${table.cancelledItems} AND ${table.totalItems} = ${table.pendingItems} + ${table.runningItems} + ${table.completedItems}`
		),
	]
)

/** Immutable target snapshot and independently retryable result per rate plan. */
export const PricingBulkOperationItem = pgTable(
	"PricingBulkOperationItem",
	{
		id: pk(),
		jobId: txt("jobId").references(() => PricingBulkOperationJob.id, { onDelete: "cascade" }),
		ratePlanId: txt("ratePlanId").references(() => RatePlan.id),
		productIdSnapshot: txt("productIdSnapshot"),
		productNameSnapshot: txtOpt("productNameSnapshot"),
		variantIdSnapshot: txt("variantIdSnapshot"),
		variantNameSnapshot: txtOpt("variantNameSnapshot"),
		status: text("status").default("queued").notNull(),
		attempts: intDefault("attempts", 0),
		ruleId: txtOpt("ruleId").references(() => CommercialRule.id, { onDelete: "set null" }),
		previewResultJson: jsonb("previewResultJson"),
		materializationResultJson: jsonb("materializationResultJson"),
		errorCode: txtOpt("errorCode"),
		errorDetail: txtOpt("errorDetail"),
		commercialImpactJson: jsonb("commercialImpactJson"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
		startedAt: ts("startedAt"),
		finishedAt: ts("finishedAt"),
	},
	(table) => [
		uniqueIndex("PricingBulkOperationItem_job_ratePlan_unique").on(table.jobId, table.ratePlanId),
		index("PricingBulkOperationItem_job_status_idx").on(table.jobId, table.status, table.createdAt),
		index("PricingBulkOperationItem_ratePlan_status_idx").on(table.ratePlanId, table.status),
		check(
			"PricingBulkOperationItem_status_check",
			sql`${table.status} IN ('queued', 'running', 'succeeded', 'failed', 'skipped', 'cancelled')`
		),
		check("PricingBulkOperationItem_attempts_check", sql`${table.attempts} >= 0`),
	]
)

export const EffectiveRestriction = pgTable(
	"EffectiveRestriction",
	{
		id: pk(),
		variantId: txt("variantId").references(() => Variant.id),
		ratePlanId: txtOpt("ratePlanId").references(() => RatePlan.id),
		date: day("date"),
		minStay: intOpt("minStay"),
		maxStay: intOpt("maxStay"),
		minLeadTime: intOpt("minLeadTime"),
		maxLeadTime: intOpt("maxLeadTime"),
		cta: boolDefault("cta", false),
		ctd: boolDefault("ctd", false),
		stopSell: boolDefault("stopSell", false),
		priority: intDefault("priority", 0),
		computedAt: tsReq("computedAt"),
	},
	(table) => [
		uniqueIndex("EffectiveRestriction_variant_rate_date_unique").on(
			table.variantId,
			table.ratePlanId,
			table.date
		),
		index("EffectiveRestriction_variant_date_idx").on(table.variantId, table.date),
		index("EffectiveRestriction_ratePlan_date_idx").on(table.ratePlanId, table.date),
	]
)

export const EffectivePricing = pgTable(
	"EffectivePricing",
	{
		id: pk(),
		variantId: txt("variantId").references(() => Variant.id),
		ratePlanId: txt("ratePlanId").references(() => RatePlan.id),
		date: day("date"),
		occupancyKey: txt("occupancyKey"),
		baseComponent: amount("baseComponent"),
		occupancyAdjustment: amount("occupancyAdjustment"),
		ruleAdjustment: amount("ruleAdjustment"),
		finalBasePrice: amount("finalBasePrice"),
		currency: text("currency").default("USD").notNull(),
		computedAt: tsReq("computedAt"),
		sourceVersion: text("sourceVersion").default("effective_pricing").notNull(),
	},
	(table) => [
		uniqueIndex("EffectivePricing_variant_rate_date_occupancy_unique").on(
			table.variantId,
			table.ratePlanId,
			table.date,
			table.occupancyKey
		),
		index("EffectivePricing_ratePlan_date_idx").on(table.ratePlanId, table.date),
		index("EffectivePricing_ratePlan_occupancy_date_idx").on(
			table.ratePlanId,
			table.occupancyKey,
			table.date,
			table.computedAt
		),
		index("EffectivePricing_variant_date_occupancy_idx").on(
			table.variantId,
			table.date,
			table.occupancyKey
		),
	]
)

export const TaxFeeDefinition = pgTable(
	"TaxFeeDefinition",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		code: txt("code"),
		name: txt("name"),
		kind: txt("kind"),
		calculationType: txt("calculationType"),
		value: amount("value"),
		currency: txtOpt("currency"),
		inclusionType: txt("inclusionType"),
		appliesPer: txt("appliesPer"),
		priority: intDefault("priority", 0),
		jurisdictionJson: jsonb("jurisdictionJson"),
		effectiveFrom: ts("effectiveFrom"),
		effectiveTo: ts("effectiveTo"),
		status: text("status").default("active").notNull(),
		editingState: text("editingState").default("draft").notNull(),
		currentVersionId: txtOpt("currentVersionId"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("TaxFeeDefinition_provider_status_priority_idx").on(
			table.providerId,
			table.status,
			table.priority
		),
		index("TaxFeeDefinition_provider_code_status_idx").on(
			table.providerId,
			table.code,
			table.status
		),
	]
)

/** Immutable publication history. TaxFeeDefinition keeps the current version pointer. */
export const TaxFeeDefinitionVersion = pgTable(
	"TaxFeeDefinitionVersion",
	{
		id: pk(),
		taxFeeDefinitionId: txt("taxFeeDefinitionId").references(() => TaxFeeDefinition.id),
		version: int("version"),
		publicationState: text("publicationState").notNull(),
		snapshotJson: jsonb("snapshotJson").notNull(),
		createdByUserId: txtOpt("createdByUserId").references(() => User.id),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("TaxFeeDefinitionVersion_definition_version_unique").on(
			table.taxFeeDefinitionId,
			table.version
		),
		index("TaxFeeDefinitionVersion_definition_created_idx").on(
			table.taxFeeDefinitionId,
			table.createdAt
		),
	]
)

/** Mutable editor state for a released definition. Sales never read this table. */
export const TaxFeeDefinitionDraft = pgTable(
	"TaxFeeDefinitionDraft",
	{
		definitionId: pk("definitionId").references(() => TaxFeeDefinition.id),
		baseVersionId: txtOpt("baseVersionId").references(() => TaxFeeDefinitionVersion.id),
		code: txt("code"),
		name: txt("name"),
		kind: txt("kind"),
		calculationType: txt("calculationType"),
		value: amount("value"),
		currency: txtOpt("currency"),
		inclusionType: txt("inclusionType"),
		appliesPer: txt("appliesPer"),
		priority: intDefault("priority", 0),
		jurisdictionJson: jsonb("jurisdictionJson"),
		effectiveFrom: ts("effectiveFrom"),
		effectiveTo: ts("effectiveTo"),
		updatedByUserId: txtOpt("updatedByUserId").references(() => User.id),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [index("TaxFeeDefinitionDraft_base_version_idx").on(table.baseVersionId)]
)

/** Append-only fiscal operations ledger. It never backs an editable UI surface. */
export const FiscalActivityEvent = pgTable(
	"FiscalActivityEvent",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		eventType: txt("eventType"),
		definitionId: txtOpt("definitionId").references(() => TaxFeeDefinition.id),
		definitionVersionId: txtOpt("definitionVersionId").references(() => TaxFeeDefinitionVersion.id),
		productId: txtOpt("productId").references(() => Product.id),
		channel: txtOpt("channel"),
		syncRunId: txtOpt("syncRunId").references(() => ProviderIntegrationSyncRun.id),
		actorUserId: txtOpt("actorUserId").references(() => User.id),
		actorRole: txtOpt("actorRole"),
		correlationId: txtOpt("correlationId"),
		result: text("result").default("succeeded").notNull(),
		riskLevel: text("riskLevel").default("low").notNull(),
		beforeJson: jsonb("beforeJson"),
		afterJson: jsonb("afterJson"),
		contextJson: jsonb("contextJson"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("FiscalActivityEvent_provider_created_idx").on(table.providerId, table.createdAt),
		index("FiscalActivityEvent_provider_type_created_idx").on(
			table.providerId,
			table.eventType,
			table.createdAt
		),
		index("FiscalActivityEvent_correlation_idx").on(table.correlationId),
	]
)

export const FiscalExportJob = pgTable(
	"FiscalExportJob",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		requestedByUserId: txtOpt("requestedByUserId").references(() => User.id),
		format: txt("format"),
		status: text("status").default("requested").notNull(),
		from: day("from"),
		to: day("to"),
		correlationId: txt("correlationId"),
		createdAt: now("createdAt"),
		completedAt: ts("completedAt"),
	},
	(table) => [index("FiscalExportJob_provider_created_idx").on(table.providerId, table.createdAt)]
)

export const FiscalReconciliationCase = pgTable(
	"FiscalReconciliationCase",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		bookingId: txt("bookingId").references(() => Booking.id),
		status: text("status").default("open").notNull(),
		assigneeUserId: txtOpt("assigneeUserId").references(() => User.id),
		resolutionComment: txtOpt("resolutionComment"),
		evidenceJson: jsonb("evidenceJson").notNull(),
		openedAt: now("openedAt"),
		resolvedAt: ts("resolvedAt"),
		resolvedByUserId: txtOpt("resolvedByUserId").references(() => User.id),
	},
	(table) => [
		index("FiscalReconciliationCase_provider_status_idx").on(table.providerId, table.status),
		uniqueIndex("FiscalReconciliationCase_provider_booking_unique").on(
			table.providerId,
			table.bookingId
		),
	]
)

export const FiscalChannelPublication = pgTable(
	"FiscalChannelPublication",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		definitionId: txt("definitionId").references(() => TaxFeeDefinition.id),
		definitionVersionId: txtOpt("definitionVersionId").references(() => TaxFeeDefinitionVersion.id),
		connectionId: txt("connectionId").references(() => ProviderIntegrationConnection.id),
		channel: txt("channel"),
		syncRunId: txtOpt("syncRunId").references(() => ProviderIntegrationSyncRun.id),
		status: text("status").default("pending").notNull(),
		divergenceJson: jsonb("divergenceJson"),
		payloadJson: jsonb("payloadJson"),
		confirmedAt: ts("confirmedAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("FiscalChannelPublication_version_connection_unique").on(
			table.definitionVersionId,
			table.connectionId
		),
		index("FiscalChannelPublication_provider_status_idx").on(table.providerId, table.status),
	]
)

export const TaxFeeAssignment = pgTable(
	"TaxFeeAssignment",
	{
		id: pk(),
		taxFeeDefinitionId: txt("taxFeeDefinitionId").references(() => TaxFeeDefinition.id),
		scope: txt("scope"),
		providerTargetId: txtOpt("providerTargetId").references(() => Provider.id),
		productTargetId: txtOpt("productTargetId").references(() => Product.id),
		variantTargetId: txtOpt("variantTargetId").references(() => Variant.id),
		ratePlanTargetId: txtOpt("ratePlanTargetId").references(() => RatePlan.id),
		/** Derived projection for inheritance queries; never writable application state. */
		scopeId: txtOpt("scopeId").generatedAlwaysAs(
			sql`coalesce("providerTargetId", "productTargetId", "variantTargetId", "ratePlanTargetId")`
		),
		channel: txtOpt("channel"),
		status: text("status").default("active").notNull(),
		effectiveFrom: ts("effectiveFrom"),
		effectiveTo: ts("effectiveTo"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("TaxFeeAssignment_scope_active_channel_idx").on(
			table.scope,
			table.scopeId,
			table.status,
			table.channel
		),
		index("TaxFeeAssignment_definition_scope_active_idx").on(
			table.taxFeeDefinitionId,
			table.scope,
			table.scopeId,
			table.status,
			table.channel
		),
		index("TaxFeeAssignment_effective_range_idx").on(
			table.status,
			table.effectiveFrom,
			table.effectiveTo
		),
		check(
			"TaxFeeAssignment_typed_target_check",
			sql`(
				(${table.scope} = 'global' AND ${table.providerTargetId} IS NULL AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'provider' AND ${table.providerTargetId} IS NOT NULL AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'product' AND ${table.providerTargetId} IS NULL AND ${table.productTargetId} IS NOT NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'variant' AND ${table.providerTargetId} IS NULL AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NOT NULL AND ${table.ratePlanTargetId} IS NULL)
				OR (${table.scope} = 'rate_plan' AND ${table.providerTargetId} IS NULL AND ${table.productTargetId} IS NULL AND ${table.variantTargetId} IS NULL AND ${table.ratePlanTargetId} IS NOT NULL)
			)`
		),
	]
)

export const Booking = pgTable(
	"Booking",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		userId: txtOpt("userId").references(() => User.id),
		ratePlanId: txt("ratePlanId").references(() => RatePlan.id),
		bookingDate: now("bookingDate"),
		checkInDate: day("checkInDate"),
		checkOutDate: day("checkOutDate"),
		numAdults: intDefault("numAdults", 1),
		numChildren: intDefault("numChildren", 0),
		totalAmount: amount("totalAmount"),
		status: text("status").default("draft").notNull(),
		operationalStatus: text("operationalStatus").default("pending_arrival").notNull(),
		checkedInAt: ts("checkedInAt"),
		checkedInBy: txtOpt("checkedInBy").references(() => User.id),
		checkedOutAt: ts("checkedOutAt"),
		checkedOutBy: txtOpt("checkedOutBy").references(() => User.id),
		noShowAt: ts("noShowAt"),
		noShowBy: txtOpt("noShowBy").references(() => User.id),
		notes: txtOpt("notes"),
		currency: txt("currency"),
		source: text("source").default("web").notNull(),
		confirmedAt: ts("confirmedAt"),
		guestEmailSnapshot: txtOpt("guestEmailSnapshot"),
		guestNameSnapshot: txtOpt("guestNameSnapshot"),
		guestContactSnapshotJson: jsonb("guestContactSnapshotJson"),
		lifecycleAuditJson: jsonb("lifecycleAuditJson"),
		refundHandoffSnapshotJson: jsonb("refundHandoffSnapshotJson"),
		guestExpectationsSnapshotJson: jsonb("guestExpectationsSnapshotJson"),
		contractSnapshotVersion: txtOpt("contractSnapshotVersion"),
		integrationConnectionId: txtOpt("integrationConnectionId").references(
			() => ProviderIntegrationConnection.id,
			{ onDelete: "set null" }
		),
		externalBookingId: txtOpt("externalBookingId"),
		externalRevisionId: txtOpt("externalRevisionId"),
		externalRevisionAt: ts("externalRevisionAt"),
	},
	(table) => [
		index("Booking_provider_status_checkin_idx").on(
			table.providerId,
			table.status,
			table.checkInDate
		),
		index("Booking_provider_operation_checkout_idx").on(
			table.providerId,
			table.operationalStatus,
			table.checkOutDate
		),
		index("Booking_ratePlanId_idx").on(table.ratePlanId),
		uniqueIndex("Booking_connection_external_booking_unique")
			.on(table.integrationConnectionId, table.externalBookingId)
			.where(
				sql`${table.integrationConnectionId} IS NOT NULL AND ${table.externalBookingId} IS NOT NULL`
			),
		uniqueIndex("Booking_connection_external_revision_unique")
			.on(table.integrationConnectionId, table.externalRevisionId)
			.where(
				sql`${table.integrationConnectionId} IS NOT NULL AND ${table.externalRevisionId} IS NOT NULL`
			),
		index("Booking_provider_source_booking_date_idx").on(
			table.providerId,
			table.source,
			table.bookingDate.desc()
		),
	]
)

/** Guest voucher issued on tour booking confirm (day-of ops via Booking.checkedInAt). */
export const BookingVoucher = pgTable(
	"BookingVoucher",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		code: txt("code"),
		status: txt("status"),
		issuedAt: now("issuedAt"),
		redeemedAt: ts("redeemedAt"),
		instructionsJson: jsonb("instructionsJson"),
		qrPayload: txtOpt("qrPayload"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		uniqueIndex("BookingVoucher_bookingId_unique").on(table.bookingId),
		uniqueIndex("BookingVoucher_code_unique").on(table.code),
		index("BookingVoucher_status_idx").on(table.status),
		check("BookingVoucher_status_check", sql`${table.status} in ('issued', 'redeemed', 'void')`),
	]
)

export const BookingLineItem = pgTable(
	"BookingLineItem",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		variantId: txt("variantId").references(() => Variant.id),
		ratePlanId: txt("ratePlanId").references(() => RatePlan.id),
		checkIn: day("checkIn"),
		checkOut: day("checkOut"),
		adults: int("adults"),
		children: int("children"),
		subtotalAmount: amount("subtotalAmount"),
		taxAmount: amount("taxAmount"),
		totalAmount: amount("totalAmount"),
		pricingBreakdownJson: jsonb("pricingBreakdownJson"),
		providerIdSnapshot: txtOpt("providerIdSnapshot"),
		productIdSnapshot: txtOpt("productIdSnapshot"),
		productNameSnapshot: txtOpt("productNameSnapshot"),
		variantNameSnapshot: txtOpt("variantNameSnapshot"),
		ratePlanNameSnapshot: txtOpt("ratePlanNameSnapshot"),
		occupancySnapshotJson: jsonb("occupancySnapshotJson"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("BookingLineItem_bookingId_idx").on(table.bookingId),
		index("BookingLineItem_variantId_idx").on(table.variantId),
		index("BookingLineItem_ratePlanId_idx").on(table.ratePlanId),
	]
)

export type BookingLineItemRow = typeof BookingLineItem.$inferSelect
export type BookingLineItemInsert = typeof BookingLineItem.$inferInsert

export const InventoryLock = pgTable(
	"InventoryLock",
	{
		id: pk(),
		holdId: txtOpt("holdId"),
		variantId: txt("variantId").references(() => Variant.id),
		date: day("date"),
		quantity: intDefault("quantity", 1),
		expiresAt: tsReq("expiresAt"),
		bookingId: txtOpt("bookingId").references(() => Booking.id),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("InventoryLock_variantId_date_idx").on(table.variantId, table.date),
		index("InventoryLock_holdId_idx").on(table.holdId),
	]
)

export const Hold = pgTable(
	"Hold",
	{
		id: pk(),
		variantId: txt("variantId").references(() => Variant.id),
		ratePlanId: txt("ratePlanId").references(() => RatePlan.id),
		checkIn: day("checkIn"),
		checkOut: day("checkOut"),
		channel: txtOpt("channel"),
		expiresAt: tsReq("expiresAt"),
		policySnapshotJson: jsonb("policySnapshotJson").notNull(),
		guestExpectationsSnapshotJson: jsonb("guestExpectationsSnapshotJson"),
		commercialSnapshotVersion: text("commercialSnapshotVersion").notNull(),
		priceQuoteId: txtOpt("priceQuoteId"),
		commercialSnapshotJson: jsonb("commercialSnapshotJson"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("Hold_variantId_checkIn_idx").on(table.variantId, table.checkIn),
		index("Hold_expiresAt_idx").on(table.expiresAt),
		index("Hold_priceQuoteId_idx").on(table.priceQuoteId),
		check(
			"Hold_commercial_snapshot_check",
			sql`(${table.commercialSnapshotVersion} = 'legacy' AND ${table.priceQuoteId} IS NULL AND ${table.commercialSnapshotJson} IS NULL) OR (${table.commercialSnapshotVersion} = 'hold_commercial_snapshot_v1' AND ${table.priceQuoteId} IS NOT NULL AND ${table.commercialSnapshotJson} IS NOT NULL AND (${table.commercialSnapshotJson} -> 'priceQuote' ->> 'quoteId') = ${table.priceQuoteId})`
		),
	]
)

export const BookingPolicySnapshot = pgTable(
	"BookingPolicySnapshot",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		category: txt("category"),
		policyId: txtOpt("policyId").references(() => Policy.id),
		policySnapshotJson: jsonb("policySnapshotJson").notNull(),
		createdAt: ts("createdAt"),
	},
	(table) => [
		uniqueIndex("BookingPolicySnapshot_bookingId_category_unique").on(
			table.bookingId,
			table.category
		),
	]
)

export const BookingTaxFee = pgTable(
	"BookingTaxFee",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		name: txtOpt("name"),
		breakdownJson: jsonb("breakdownJson").notNull(),
		totalAmount: amount("totalAmount"),
		createdAt: now("createdAt"),
	},
	(table) => [index("BookingTaxFee_bookingId_idx").on(table.bookingId)]
)

export const FinancialExceptionRecord = pgTable(
	"FinancialExceptionRecord",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		code: txt("code"),
		severity: txt("severity"),
		status: txt("status"),
		basis: txt("basis"),
		reason: txt("reason"),
		nextOwner: txt("nextOwner"),
		source: txt("source"),
		openedAt: tsReq("openedAt"),
		acknowledgedAt: ts("acknowledgedAt"),
		resolvedAt: ts("resolvedAt"),
		resolvedBy: txtOpt("resolvedBy"),
		resolutionNote: txtOpt("resolutionNote"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("FinancialExceptionRecord_bookingId_idx").on(table.bookingId),
		index("FinancialExceptionRecord_booking_code_idx").on(table.bookingId, table.code),
		index("FinancialExceptionRecord_provider_status_idx").on(table.providerId, table.status),
		index("FinancialExceptionRecord_provider_code_status_idx").on(
			table.providerId,
			table.code,
			table.status
		),
		index("FinancialExceptionRecord_provider_owner_status_idx").on(
			table.providerId,
			table.nextOwner,
			table.status
		),
		index("FinancialExceptionRecord_openedAt_idx").on(table.openedAt),
	]
)

export const FinancialReference = pgTable(
	"FinancialReference",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		type: txt("type"),
		referenceValue: txt("referenceValue"),
		externalSystem: txtOpt("externalSystem"),
		amount: amountOpt("amount"),
		currency: txtOpt("currency"),
		recordedAt: tsReq("recordedAt"),
		source: txt("source"),
		basis: txt("basis"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("FinancialReference_bookingId_idx").on(table.bookingId),
		index("FinancialReference_booking_type_idx").on(table.bookingId, table.type),
		index("FinancialReference_provider_type_idx").on(table.providerId, table.type),
		index("FinancialReference_value_idx").on(table.referenceValue),
	]
)

export const RefundHandoffRecord = pgTable(
	"RefundHandoffRecord",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		status: txt("status"),
		reason: txt("reason"),
		refundType: txt("refundType"),
		expectedAmount: amountOpt("expectedAmount"),
		currency: txtOpt("currency"),
		basis: txt("basis"),
		nextOwner: txt("nextOwner"),
		openedAt: tsReq("openedAt"),
		acknowledgedAt: ts("acknowledgedAt"),
		closedAt: ts("closedAt"),
		notes: txtOpt("notes"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("RefundHandoffRecord_bookingId_idx").on(table.bookingId),
		index("RefundHandoffRecord_provider_status_idx").on(table.providerId, table.status),
		index("RefundHandoffRecord_provider_owner_status_idx").on(
			table.providerId,
			table.nextOwner,
			table.status
		),
		index("RefundHandoffRecord_openedAt_idx").on(table.openedAt),
	]
)

export const RefundQuote = pgTable(
	"RefundQuote",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		status: txt("status"),
		reason: txt("reason"),
		currency: txt("currency"),
		grossAmount: amount("grossAmount"),
		refundAmount: amount("refundAmount"),
		nonRefundableAmount: amount("nonRefundableAmount"),
		taxFeeRefundAmount: amount("taxFeeRefundAmount"),
		payoutImpactAmount: amount("payoutImpactAmount"),
		paymentDueLocal: txtOpt("paymentDueLocal"),
		cancellationDeadlineLocal: txtOpt("cancellationDeadlineLocal"),
		refundPercent: ratioOpt("refundPercent"),
		policySnapshotJson: jsonb("policySnapshotJson").notNull(),
		linesJson: jsonb("linesJson").notNull(),
		calculationSnapshotJson: jsonb("calculationSnapshotJson").notNull(),
		idempotencyKey: txt("idempotencyKey"),
		quotedAt: tsReq("quotedAt"),
		expiresAt: ts("expiresAt"),
		createdBy: txtOpt("createdBy"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("RefundQuote_bookingId_idx").on(table.bookingId),
		index("RefundQuote_provider_status_idx").on(table.providerId, table.status),
		uniqueIndex("RefundQuote_idempotencyKey_unique").on(table.idempotencyKey),
		index("RefundQuote_quotedAt_idx").on(table.quotedAt),
	]
)

export const RefundLedger = pgTable(
	"RefundLedger",
	{
		id: pk(),
		refundQuoteId: txt("refundQuoteId").references(() => RefundQuote.id),
		bookingId: txt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		status: txt("status"),
		currency: txt("currency"),
		refundAmount: amount("refundAmount"),
		payoutImpactAmount: amount("payoutImpactAmount"),
		paymentTransactionId: txtOpt("paymentTransactionId").references(() => PaymentTransaction.id),
		externalReference: txtOpt("externalReference"),
		basis: txt("basis"),
		calculationSnapshotJson: jsonb("calculationSnapshotJson").notNull(),
		appliedAt: tsReq("appliedAt"),
		appliedBy: txtOpt("appliedBy"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("RefundLedger_bookingId_idx").on(table.bookingId),
		index("RefundLedger_provider_status_idx").on(table.providerId, table.status),
		uniqueIndex("RefundLedger_refundQuoteId_unique").on(table.refundQuoteId),
		index("RefundLedger_paymentTransactionId_idx").on(table.paymentTransactionId),
		index("RefundLedger_appliedAt_idx").on(table.appliedAt),
	]
)

export const FinancialReviewEvent = pgTable(
	"FinancialReviewEvent",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		financialExceptionId: txtOpt("financialExceptionId").references(
			() => FinancialExceptionRecord.id
		),
		financialReferenceId: txtOpt("financialReferenceId").references(() => FinancialReference.id),
		refundHandoffId: txtOpt("refundHandoffId").references(() => RefundHandoffRecord.id),
		reconciliationMatchId: txtOpt("reconciliationMatchId").references(() => ReconciliationMatch.id),
		paymentTransactionId: txtOpt("paymentTransactionId").references(() => PaymentTransaction.id),
		settlementRecordId: txtOpt("settlementRecordId").references(() => FinancialSettlementRecord.id),
		type: txt("type"),
		actorId: txtOpt("actorId"),
		actorType: txt("actorType"),
		payloadJson: jsonb("payloadJson"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("FinancialReviewEvent_bookingId_idx").on(table.bookingId),
		index("FinancialReviewEvent_provider_created_idx").on(table.providerId, table.createdAt),
		index("FinancialReviewEvent_financialExceptionId_idx").on(table.financialExceptionId),
		index("FinancialReviewEvent_financialReferenceId_idx").on(table.financialReferenceId),
		index("FinancialReviewEvent_refundHandoffId_idx").on(table.refundHandoffId),
		index("FinancialReviewEvent_reconciliationMatchId_idx").on(table.reconciliationMatchId),
		index("FinancialReviewEvent_paymentTransactionId_idx").on(table.paymentTransactionId),
		index("FinancialReviewEvent_settlementRecordId_idx").on(table.settlementRecordId),
		uniqueIndex("FinancialReviewEvent_payment_association_unique")
			.on(table.paymentTransactionId)
			.where(
				sql`${table.type} = 'external_evidence_associated' AND ${table.paymentTransactionId} IS NOT NULL`
			),
		uniqueIndex("FinancialReviewEvent_settlement_association_unique")
			.on(table.settlementRecordId)
			.where(
				sql`${table.type} = 'external_evidence_associated' AND ${table.settlementRecordId} IS NOT NULL`
			),
		check(
			"FinancialReviewEvent_external_association_target_check",
			sql`(
				${table.type} = 'external_evidence_associated'
				AND num_nonnulls(${table.paymentTransactionId}, ${table.settlementRecordId}) = 1
				AND ${table.financialExceptionId} IS NULL
				AND ${table.financialReferenceId} IS NULL
				AND ${table.refundHandoffId} IS NULL
				AND ${table.reconciliationMatchId} IS NULL
			) OR (
				${table.type} <> 'external_evidence_associated'
				AND ${table.paymentTransactionId} IS NULL
				AND ${table.settlementRecordId} IS NULL
			)`
		),
	]
)

export const PaymentTransaction = pgTable(
	"PaymentTransaction",
	{
		id: pk(),
		// Imported PSP evidence can arrive before it is reconciled to a reservation.
		bookingId: txtOpt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		type: txt("type"),
		status: txt("status"),
		amount: amount("amount"),
		currency: txt("currency"),
		externalReference: txt("externalReference"),
		pspProvider: txt("pspProvider"),
		idempotencyKey: txt("idempotencyKey"),
		occurredAt: tsReq("occurredAt"),
		source: txt("source"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("PaymentTransaction_bookingId_idx").on(table.bookingId),
		index("PaymentTransaction_provider_type_status_idx").on(
			table.providerId,
			table.type,
			table.status
		),
		uniqueIndex("PaymentTransaction_provider_psp_external_type_unique").on(
			table.providerId,
			table.pspProvider,
			table.externalReference,
			table.type
		),
		index("PaymentTransaction_idempotencyKey_idx").on(table.idempotencyKey),
		index("PaymentTransaction_occurredAt_idx").on(table.occurredAt),
	]
)

export const FinancialSettlementRecord = pgTable(
	"FinancialSettlementRecord",
	{
		id: pk(),
		// External settlements can be retained while awaiting a booking match.
		bookingId: txtOpt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		settlementReference: txt("settlementReference"),
		amount: amount("amount"),
		currency: txt("currency"),
		settlementDate: tsReq("settlementDate"),
		source: txt("source"),
		matchedAt: ts("matchedAt"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("FinancialSettlementRecord_bookingId_idx").on(table.bookingId),
		uniqueIndex("FinancialSettlementRecord_provider_reference_unique").on(
			table.providerId,
			table.settlementReference
		),
		index("FinancialSettlementRecord_settlementDate_idx").on(table.settlementDate),
	]
)

export const ReconciliationMatch = pgTable(
	"ReconciliationMatch",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		contractAmount: amount("contractAmount"),
		paymentAmount: amountOpt("paymentAmount"),
		settlementAmount: amountOpt("settlementAmount"),
		differenceAmount: amount("differenceAmount"),
		status: txt("status"),
		mismatchReasons: jsonb("mismatchReasons"),
		basis: txt("basis"),
		reviewStatus: txtOpt("reviewStatus"),
		reviewState: txtOpt("reviewState"),
		comparisonFingerprint: txtOpt("comparisonFingerprint"),
		reviewFingerprint: txtOpt("reviewFingerprint"),
		reviewedAt: ts("reviewedAt"),
		reviewedBy: txtOpt("reviewedBy"),
		reviewNote: txtOpt("reviewNote"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ReconciliationMatch_bookingId_idx").on(table.bookingId),
		index("ReconciliationMatch_provider_status_idx").on(table.providerId, table.status),
		index("ReconciliationMatch_provider_reviewStatus_idx").on(table.providerId, table.reviewStatus),
		index("ReconciliationMatch_updatedAt_idx").on(table.updatedAt),
	]
)

export const ProviderFinancialProfile = pgTable(
	"ProviderFinancialProfile",
	{
		providerId: text("providerId")
			.primaryKey()
			.references(() => Provider.id),
		payoutMethodReference: txtOpt("payoutMethodReference"),
		payoutSchedule: txt("payoutSchedule"),
		currency: txt("currency"),
		taxProfileStatus: txt("taxProfileStatus"),
		status: txt("status"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderFinancialProfile_status_idx").on(table.status),
		index("ProviderFinancialProfile_taxProfileStatus_idx").on(table.taxProfileStatus),
	]
)

export const FinancialProviderSummary = pgTable(
	"FinancialProviderSummary",
	{
		providerId: text("providerId")
			.primaryKey()
			.references(() => Provider.id),
		summaryJson: jsonb("summaryJson").notNull(),
		collectionsJson: jsonb("collectionsJson").notNull(),
		refundsJson: jsonb("refundsJson").notNull(),
		exceptionsJson: jsonb("exceptionsJson").notNull(),
		settlementsJson: jsonb("settlementsJson").notNull(),
		computedAt: now("computedAt"),
		invalidatedAt: ts("invalidatedAt"),
		invalidationReason: txtOpt("invalidationReason"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("FinancialProviderSummary_computedAt_idx").on(table.computedAt),
		index("FinancialProviderSummary_invalidatedAt_idx").on(table.invalidatedAt),
	]
)

export const CommissionSnapshot = pgTable(
	"CommissionSnapshot",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		/** Accepted commercial line the commission was frozen under; null = legacy snapshot without declared line. */
		commercialLine: txtOpt("commercialLine"),
		/** Version of the provider+line agreement applied; null/"undeclared" = no accepted agreement recorded. */
		agreementVersion: txtOpt("agreementVersion"),
		commissionRate: ratioOpt("commissionRate").notNull(),
		commissionAmount: amount("commissionAmount"),
		basis: txt("basis"),
		currency: txt("currency"),
		snapshotAt: tsReq("snapshotAt"),
		createdAt: now("createdAt"),
	},
	(table) => [
		index("CommissionSnapshot_booking_provider_idx").on(table.bookingId, table.providerId),
		index("CommissionSnapshot_provider_snapshot_idx").on(table.providerId, table.snapshotAt),
		index("CommissionSnapshot_provider_line_idx").on(table.providerId, table.commercialLine),
	]
)

export const ProviderPayableSnapshot = pgTable(
	"ProviderPayableSnapshot",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		grossAmount: amount("grossAmount"),
		commissionAmount: amount("commissionAmount"),
		taxAmount: amount("taxAmount"),
		netPayable: amount("netPayable"),
		currency: txt("currency"),
		basis: txt("basis"),
		snapshotAt: tsReq("snapshotAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderPayableSnapshot_booking_provider_idx").on(table.bookingId, table.providerId),
		index("ProviderPayableSnapshot_provider_snapshot_idx").on(table.providerId, table.snapshotAt),
	]
)

export const PayoutRecord = pgTable(
	"PayoutRecord",
	{
		id: pk(),
		bookingId: txtOpt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		status: txt("status"),
		payoutReference: txtOpt("payoutReference"),
		amount: amountOpt("amount"),
		currency: txtOpt("currency"),
		basis: txt("basis"),
		recordedAt: ts("recordedAt"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("PayoutRecord_bookingId_idx").on(table.bookingId),
		index("PayoutRecord_provider_status_idx").on(table.providerId, table.status),
		index("PayoutRecord_payoutReference_idx").on(table.payoutReference),
	]
)

export const ProviderStatement = pgTable(
	"ProviderStatement",
	{
		id: pk(),
		providerId: txt("providerId").references(() => Provider.id),
		statementReference: txtOpt("statementReference"),
		periodStart: ts("periodStart"),
		periodEnd: ts("periodEnd"),
		status: txt("status"),
		totalGrossAmount: amount("totalGrossAmount"),
		totalCommissionAmount: amount("totalCommissionAmount"),
		totalTaxAmount: amount("totalTaxAmount"),
		totalNetPayable: amount("totalNetPayable"),
		currency: txt("currency"),
		basis: txt("basis"),
		createdAt: now("createdAt"),
		updatedAt: now("updatedAt"),
	},
	(table) => [
		index("ProviderStatement_provider_status_idx").on(table.providerId, table.status),
		index("ProviderStatement_statementReference_idx").on(table.statementReference),
	]
)

/** Server-stamped statements. One event of each kind per booking, never edit a prior statement. */
export const TourServiceEvent = pgTable(
	"TourServiceEvent",
	{
		id: pk(),
		bookingId: txt("bookingId").references(() => Booking.id),
		providerId: txt("providerId").references(() => Provider.id),
		actorUserId: txt("actorUserId").references(() => User.id),
		kind: txt("kind"),
		departureId: txt("departureId"),
		serviceAt: timestamp("serviceAt", { withTimezone: true }).notNull(),
		assignedGuideIds: jsonb("assignedGuideIds").notNull(),
		disputeId: txtOpt("disputeId"),
		decision: txtOpt("decision"),
		evidenceRef: txtOpt("evidenceRef"),
		reason: txtOpt("reason"),
		createdAt: now("createdAt"),
	},
	(table) => [
		uniqueIndex("TourServiceEvent_booking_kind_unique").on(table.bookingId, table.kind),
		index("TourServiceEvent_provider_service_idx").on(table.providerId, table.serviceAt),
		check(
			"TourServiceEvent_kind_check",
			sql`((${table.kind} IN ('reported', 'confirmed', 'disputed') AND ${table.decision} IS NULL AND ${table.disputeId} IS NULL AND ${table.reason} IS NULL AND ${table.evidenceRef} IS NULL) OR (${table.kind} = 'resolved' AND ${table.decision} IS NOT NULL AND ${table.decision} IN ('completed','excluded','provider_failure') AND ${table.disputeId} IS NOT NULL AND ${table.reason} IS NOT NULL AND length(trim(${table.reason})) BETWEEN 12 AND 800 AND ${table.evidenceRef} IS NOT NULL AND length(trim(${table.evidenceRef})) BETWEEN 3 AND 160))`
		),
	]
)
