import {
	and,
	db,
	eq,
	EffectiveAvailability,
	EffectivePricing,
	EffectiveRestriction,
	gte,
	inArray,
	isNull,
	lt,
	or,
	Product,
	RatePlan,
	SearchUnitView,
	sql,
	Variant,
	VariantCapacity,
} from "@/shared/infrastructure/db/compat"
import { createHash } from "node:crypto"

export type SearchUnitViewReadRow = {
	variantId: string
	ratePlanId: string
	ratePlanName: string | null
	currency: string
	date: string
	isAvailable: boolean
	hasAvailability: boolean
	hasPrice: boolean
	availableUnits: number
	pricePerNight: number | null
	minStay: number | null
	maxStay: number | null
	minLeadTime: number | null
	maxLeadTime: number | null
	cta: boolean
	ctd: boolean
	primaryBlocker: string | null
}

export type EffectivePricingReadRow = {
	variantId: string
	ratePlanId: string
	date: string
	occupancyKey: string
	finalBasePrice: number
	baseComponent: number
	occupancyAdjustment: number
	ruleAdjustment: number
}

export type SearchUnitViewUpsertRow = {
	id: string
	variantId: string
	productId: string
	ratePlanId: string
	date: string
	occupancyKey: string
	totalGuests: number
	hasAvailability: boolean
	hasPrice: boolean
	isAvailable: boolean
	availableUnits: number
	pricePerNight: number | null
	currency: string
	primaryBlocker: string | null
	minStay: number | null
	maxStay: number | null
	minLeadTime: number | null
	maxLeadTime: number | null
	cta: boolean
	ctd: boolean
	computedAt: Date
	sourceVersion: string
}

export type SearchUnitViewStoredRow = {
	variantId: string
	ratePlanId: string
	date: string
	occupancyKey: string
	totalGuests: number
	hasAvailability: boolean
	hasPrice: boolean
	isAvailable: boolean
	availableUnits: number
	pricePerNight: number | null
	currency: string
	primaryBlocker: string | null
	minStay: number | null
	maxStay: number | null
	minLeadTime: number | null
	maxLeadTime: number | null
	cta: boolean
	ctd: boolean
	computedAt: string
	sourceVersion: string
}

export type SearchViewVariantScopeRow = {
	variantId: string
	productId: string
	isActive: boolean
}

export type SearchViewHealthRow = {
	variantId: string
	date: string
	occupancyKey: string
	primaryBlocker: string | null
	computedAt: string
}

export const searchReadModelRepository = {
	async listSearchViewVariantScope(params?: {
		variantId?: string
		productId?: string
		activeOnly?: boolean
	}): Promise<SearchViewVariantScopeRow[]> {
		const activeOnly = params?.activeOnly ?? true
		const filters = [] as Array<ReturnType<typeof eq>>
		if (params?.variantId) {
			filters.push(eq(Variant.id, params.variantId))
		}
		if (params?.productId) {
			filters.push(eq(Variant.productId, params.productId))
		}
		if (activeOnly) {
			filters.push(eq(Variant.salesEnabled, true))
			filters.push(eq(Variant.lifecycleState, "ready"))
		}
		const whereClause =
			filters.length === 0 ? undefined : filters.length === 1 ? filters[0] : and(...filters)
		const query = db
			.select({
				variantId: Variant.id,
				productId: Variant.productId,
				salesEnabled: Variant.salesEnabled,
			})
			.from(Variant)
		const rows = whereClause ? await query.where(whereClause) : await query
		return rows.map((row) => ({
			variantId: String(row.variantId),
			productId: String(row.productId),
			isActive: Boolean(row.salesEnabled),
		}))
	},

	async listSearchViewHealthRows(params: {
		variantIds: string[]
		from: string
		to: string
		occupancyKeys: string[]
	}): Promise<SearchViewHealthRow[]> {
		if (params.variantIds.length === 0 || params.occupancyKeys.length === 0) return []
		const rows = await db
			.select({
				variantId: SearchUnitView.variantId,
				date: SearchUnitView.date,
				occupancyKey: SearchUnitView.occupancyKey,
				primaryBlocker: SearchUnitView.primaryBlocker,
				computedAt: SearchUnitView.computedAt,
			})
			.from(SearchUnitView)
			.where(
				and(
					inArray(SearchUnitView.variantId, params.variantIds),
					gte(SearchUnitView.date, params.from),
					lt(SearchUnitView.date, params.to),
					inArray(SearchUnitView.occupancyKey, params.occupancyKeys)
				)
			)

		return rows.map((row) => ({
			variantId: String(row.variantId),
			date: String(row.date),
			occupancyKey: String(row.occupancyKey),
			primaryBlocker: row.primaryBlocker == null ? null : String(row.primaryBlocker),
			computedAt: new Date(row.computedAt).toISOString(),
		}))
	},

	async purgeStaleSearchUnitRows(cutoff: Date): Promise<number> {
		const result = await db.delete(SearchUnitView).where(lt(SearchUnitView.computedAt, cutoff))

		return Number((result as { rowsAffected?: unknown })?.rowsAffected ?? 0)
	},

	async listSearchUnitViewRows(params: {
		unitIds: string[]
		from: string
		to: string
		occupancyKey: string
	}): Promise<SearchUnitViewReadRow[]> {
		if (!params.unitIds.length) return []
		const rows = await db
			.select({
				variantId: SearchUnitView.variantId,
				ratePlanId: SearchUnitView.ratePlanId,
				date: SearchUnitView.date,
				isAvailable: SearchUnitView.isAvailable,
				hasAvailability: SearchUnitView.hasAvailability,
				hasPrice: SearchUnitView.hasPrice,
				availableUnits: SearchUnitView.availableUnits,
				pricePerNight: SearchUnitView.pricePerNight,
				minStay: SearchUnitView.minStay,
				maxStay: SearchUnitView.maxStay,
				minLeadTime: SearchUnitView.minLeadTime,
				maxLeadTime: SearchUnitView.maxLeadTime,
				cta: SearchUnitView.cta,
				ctd: SearchUnitView.ctd,
				primaryBlocker: SearchUnitView.primaryBlocker,
				currency: SearchUnitView.currency,
				ratePlanName: RatePlan.name,
			})
			.from(SearchUnitView)
			.innerJoin(RatePlan, eq(RatePlan.id, SearchUnitView.ratePlanId))
			.where(
				and(
					inArray(SearchUnitView.variantId, params.unitIds),
					gte(SearchUnitView.date, params.from),
					lt(SearchUnitView.date, params.to),
					eq(SearchUnitView.occupancyKey, params.occupancyKey)
				)
			)

		return rows.map((row) => ({
			variantId: String(row.variantId),
			ratePlanId: String(row.ratePlanId),
			ratePlanName: row.ratePlanName == null ? null : String(row.ratePlanName),
			currency: String(row.currency ?? "USD").toUpperCase(),
			date: String(row.date),
			isAvailable: Boolean(row.isAvailable),
			hasAvailability: Boolean(row.hasAvailability),
			hasPrice: Boolean(row.hasPrice),
			availableUnits: Math.max(0, Number(row.availableUnits ?? 0)),
			pricePerNight: row.pricePerNight == null ? null : Number(row.pricePerNight),
			minStay: row.minStay == null ? null : Number(row.minStay),
			maxStay: row.maxStay == null ? null : Number(row.maxStay),
			minLeadTime: row.minLeadTime == null ? null : Number(row.minLeadTime),
			maxLeadTime: row.maxLeadTime == null ? null : Number(row.maxLeadTime),
			cta: Boolean(row.cta),
			ctd: Boolean(row.ctd),
			primaryBlocker: row.primaryBlocker == null ? null : String(row.primaryBlocker),
		}))
	},

	async listEffectivePricingRows(params: {
		unitIds: string[]
		ratePlanIds: string[]
		from: string
		to: string
		occupancyKey: string
	}): Promise<EffectivePricingReadRow[]> {
		if (!params.unitIds.length || !params.ratePlanIds.length) return []
		if (!EffectivePricing || !(EffectivePricing as any).variantId) return []
		const rows = await db
			.select({
				variantId: EffectivePricing.variantId,
				ratePlanId: EffectivePricing.ratePlanId,
				date: EffectivePricing.date,
				occupancyKey: EffectivePricing.occupancyKey,
				finalBasePrice: EffectivePricing.finalBasePrice,
				baseComponent: EffectivePricing.baseComponent,
				occupancyAdjustment: EffectivePricing.occupancyAdjustment,
				ruleAdjustment: EffectivePricing.ruleAdjustment,
			})
			.from(EffectivePricing)
			.where(
				and(
					inArray(EffectivePricing.variantId, params.unitIds),
					inArray(EffectivePricing.ratePlanId, params.ratePlanIds),
					gte(EffectivePricing.date, params.from),
					lt(EffectivePricing.date, params.to),
					eq(EffectivePricing.occupancyKey, params.occupancyKey)
				)
			)

		return rows.map((row) => ({
			variantId: String(row.variantId),
			ratePlanId: String(row.ratePlanId),
			date: String(row.date),
			occupancyKey: String(row.occupancyKey),
			finalBasePrice: Number(row.finalBasePrice),
			baseComponent: Number(row.baseComponent ?? 0),
			occupancyAdjustment: Number(row.occupancyAdjustment ?? 0),
			ruleAdjustment: Number(row.ruleAdjustment ?? 0),
		}))
	},

	async resolveDefaultRatePlanIds(variantId: string): Promise<string[]> {
		const rows = await db
			.select({ id: RatePlan.id })
			.from(RatePlan)
			.where(
				and(
					eq(RatePlan.variantId, variantId),
					eq(RatePlan.isDefault, true),
					eq(RatePlan.isActive, true)
				)
			)

		return rows.map((row) => String(row.id)).filter(Boolean)
	},

	async resolveProductContext(variantId: string): Promise<{
		productId: string
		productType: string
	} | null> {
		const row = await db
			.select({ productId: Product.id, productType: Product.productType })
			.from(Variant)
			.innerJoin(Product, eq(Product.id, Variant.productId))
			.where(eq(Variant.id, variantId))
			.then((rows) => rows[0])
		return row?.productId
			? { productId: String(row.productId), productType: String(row.productType ?? "") }
			: null
	},

	async resolveGuestRange(variantId: string): Promise<number[]> {
		const capacity = await db
			.select({ maxOccupancy: VariantCapacity.maxOccupancy })
			.from(VariantCapacity)
			.where(eq(VariantCapacity.variantId, variantId))
			.then((rows) => rows[0])
		const maxOccupancy = Math.max(1, Number(capacity?.maxOccupancy ?? 2))
		return Array.from({ length: maxOccupancy }, (_, i) => i + 1)
	},

	async resolveOccupancyCombinations(
		variantId: string
	): Promise<Array<{ adults: number; children: number; infants: number }>> {
		const capacity = await db
			.select({
				maxOccupancy: VariantCapacity.maxOccupancy,
				maxAdults: VariantCapacity.maxAdults,
				maxChildren: VariantCapacity.maxChildren,
			})
			.from(VariantCapacity)
			.where(eq(VariantCapacity.variantId, variantId))
			.then((rows) => rows[0])
		const maxOccupancy = Math.max(1, Number(capacity?.maxOccupancy ?? 2))
		const maxAdults = Math.max(1, Number(capacity?.maxAdults ?? maxOccupancy))
		const maxChildren = Math.max(0, Number(capacity?.maxChildren ?? Math.min(2, maxOccupancy - 1)))

		const out: Array<{ adults: number; children: number; infants: number }> = []
		for (let adults = 1; adults <= maxAdults; adults += 1) {
			for (let children = 0; children <= maxChildren; children += 1) {
				if (adults + children > maxOccupancy) continue
				out.push({ adults, children, infants: 0 })
			}
		}
		return out
	},

	async loadMaterializationInputs(params: {
		variantId: string
		ratePlanId: string
		date: string
		occupancyKey: string
	}) {
		const pricingReadPromise: Promise<{ finalBasePrice: number | null; currency: string } | null> =
			EffectivePricing && (EffectivePricing as any).variantId
				? db
						.select({
							finalBasePrice: EffectivePricing.finalBasePrice,
							currency: EffectivePricing.currency,
						})
						.from(EffectivePricing)
						.where(
							and(
								eq(EffectivePricing.variantId, params.variantId),
								eq(EffectivePricing.ratePlanId, params.ratePlanId),
								eq(EffectivePricing.date, params.date),
								eq(EffectivePricing.occupancyKey, params.occupancyKey)
							)
						)
						.then((rows) => rows[0])
						.then((row) => row ?? null)
				: Promise.resolve(null)
		const [availabilityRow, pricingRow, restrictionRow] = await Promise.all([
			db
				.select({
					availableUnits: EffectiveAvailability.availableUnits,
				})
				.from(EffectiveAvailability)
				.where(
					and(
						eq(EffectiveAvailability.variantId, params.variantId),
						eq(EffectiveAvailability.date, params.date)
					)
				)
				.then((rows) => rows[0]),
			pricingReadPromise.then((v2Pricing) => {
				if (
					v2Pricing?.finalBasePrice != null &&
					Number.isFinite(Number(v2Pricing.finalBasePrice))
				) {
					return { finalBasePrice: Number(v2Pricing.finalBasePrice), currency: v2Pricing.currency }
				}
				return null
			}),
			db
				.select({
					stopSell: EffectiveRestriction.stopSell,
					minStay: EffectiveRestriction.minStay,
					maxStay: EffectiveRestriction.maxStay,
					minLeadTime: EffectiveRestriction.minLeadTime,
					maxLeadTime: EffectiveRestriction.maxLeadTime,
					cta: EffectiveRestriction.cta,
					ctd: EffectiveRestriction.ctd,
					ratePlanId: EffectiveRestriction.ratePlanId,
				})
				.from(EffectiveRestriction)
				.where(
					and(
						eq(EffectiveRestriction.variantId, params.variantId),
						eq(EffectiveRestriction.date, params.date),
						or(
							eq(EffectiveRestriction.ratePlanId, params.ratePlanId),
							isNull(EffectiveRestriction.ratePlanId)
						)
					)
				)
				.orderBy(sql`${EffectiveRestriction.ratePlanId} IS NULL`)
				.then((rows) => rows[0]),
		])

		return {
			availabilityRow,
			pricingRow,
			restrictionRow: restrictionRow
				? {
						stopSell: restrictionRow.stopSell,
						minStay: restrictionRow.minStay,
						maxStay: restrictionRow.maxStay,
						minLeadTime: restrictionRow.minLeadTime,
						maxLeadTime: restrictionRow.maxLeadTime,
						cta: restrictionRow.cta,
						ctd: restrictionRow.ctd,
						scope: restrictionRow.ratePlanId ? ("rate_plan" as const) : ("variant" as const),
					}
				: null,
		}
	},

	async resolveSourceVersion(params: {
		variantId: string
		ratePlanId: string
		date: string
		occupancyKey: string
	}): Promise<string> {
		const pricingVersionPromise =
			EffectivePricing && (EffectivePricing as any).variantId
				? db
						.select({ computedAt: EffectivePricing.computedAt })
						.from(EffectivePricing)
						.where(
							and(
								eq(EffectivePricing.variantId, params.variantId),
								eq(EffectivePricing.ratePlanId, params.ratePlanId),
								eq(EffectivePricing.date, params.date),
								eq(EffectivePricing.occupancyKey, params.occupancyKey)
							)
						)
						.then((rows) => rows[0])
				: Promise.resolve(null)
		const [availabilityRow, pricingRow, restrictionRow] = await Promise.all([
			db
				.select({ computedAt: EffectiveAvailability.computedAt })
				.from(EffectiveAvailability)
				.where(
					and(
						eq(EffectiveAvailability.variantId, params.variantId),
						eq(EffectiveAvailability.date, params.date)
					)
				)
				.then((rows) => rows[0]),
			pricingVersionPromise,
			db
				.select({
					computedAt: EffectiveRestriction.computedAt,
					ratePlanId: EffectiveRestriction.ratePlanId,
				})
				.from(EffectiveRestriction)
				.where(
					and(
						eq(EffectiveRestriction.variantId, params.variantId),
						eq(EffectiveRestriction.date, params.date),
						or(
							eq(EffectiveRestriction.ratePlanId, params.ratePlanId),
							isNull(EffectiveRestriction.ratePlanId)
						)
					)
				)
				.orderBy(sql`${EffectiveRestriction.ratePlanId} IS NULL`)
				.then((rows) => rows[0]),
		])
		const a = availabilityRow?.computedAt
			? new Date(availabilityRow.computedAt).toISOString()
			: "na"
		const p = pricingRow?.computedAt ? new Date(pricingRow.computedAt).toISOString() : "np"
		const restrictionTimestamp =
			restrictionRow?.computedAt != null ? new Date(restrictionRow.computedAt).toISOString() : "nr"
		return createHash("sha1")
			.update(
				JSON.stringify({
					variantId: params.variantId,
					ratePlanId: params.ratePlanId,
					date: params.date,
					occupancyKey: params.occupancyKey,
					availabilityComputedAt: a,
					pricingComputedAt: p,
					restrictionComputedAt: restrictionTimestamp,
				})
			)
			.digest("hex")
	},

	async upsertSearchUnitViewRow(row: SearchUnitViewUpsertRow): Promise<void> {
		await db
			.insert(SearchUnitView)
			.values(row as any)
			.onConflictDoUpdate({
				target: [
					SearchUnitView.variantId,
					SearchUnitView.ratePlanId,
					SearchUnitView.date,
					SearchUnitView.occupancyKey,
				],
				set: {
					productId: row.productId,
					totalGuests: row.totalGuests,
					hasAvailability: row.hasAvailability,
					hasPrice: row.hasPrice,
					isAvailable: row.isAvailable,
					availableUnits: row.availableUnits,
					pricePerNight: row.pricePerNight,
					currency: row.currency,
					primaryBlocker: row.primaryBlocker,
					minStay: row.minStay,
					maxStay: row.maxStay,
					minLeadTime: row.minLeadTime,
					maxLeadTime: row.maxLeadTime,
					cta: row.cta,
					ctd: row.ctd,
					computedAt: row.computedAt,
					sourceVersion: row.sourceVersion,
				},
			})
	},

	async getSearchUnitViewRow(params: {
		variantId: string
		ratePlanId: string
		date: string
		occupancyKey: string
	}): Promise<SearchUnitViewStoredRow | null> {
		const row = await db
			.select({
				variantId: SearchUnitView.variantId,
				ratePlanId: SearchUnitView.ratePlanId,
				date: SearchUnitView.date,
				occupancyKey: SearchUnitView.occupancyKey,
				totalGuests: SearchUnitView.totalGuests,
				hasAvailability: SearchUnitView.hasAvailability,
				hasPrice: SearchUnitView.hasPrice,
				isAvailable: SearchUnitView.isAvailable,
				availableUnits: SearchUnitView.availableUnits,
				pricePerNight: SearchUnitView.pricePerNight,
				currency: SearchUnitView.currency,
				primaryBlocker: SearchUnitView.primaryBlocker,
				minStay: SearchUnitView.minStay,
				maxStay: SearchUnitView.maxStay,
				minLeadTime: SearchUnitView.minLeadTime,
				maxLeadTime: SearchUnitView.maxLeadTime,
				cta: SearchUnitView.cta,
				ctd: SearchUnitView.ctd,
				computedAt: SearchUnitView.computedAt,
				sourceVersion: SearchUnitView.sourceVersion,
			})
			.from(SearchUnitView)
			.where(
				and(
					eq(SearchUnitView.variantId, params.variantId),
					eq(SearchUnitView.ratePlanId, params.ratePlanId),
					eq(SearchUnitView.date, params.date),
					eq(SearchUnitView.occupancyKey, params.occupancyKey)
				)
			)
			.then((rows) => rows[0])
		if (!row) return null
		return {
			variantId: String(row.variantId),
			ratePlanId: String(row.ratePlanId),
			date: String(row.date),
			occupancyKey: String(row.occupancyKey),
			totalGuests: Number(row.totalGuests ?? 0),
			hasAvailability: Boolean(row.hasAvailability),
			hasPrice: Boolean(row.hasPrice),
			isAvailable: Boolean(row.isAvailable),
			availableUnits: Number(row.availableUnits ?? 0),
			pricePerNight: row.pricePerNight == null ? null : Number(row.pricePerNight),
			currency: String(row.currency ?? "USD"),
			primaryBlocker: row.primaryBlocker == null ? null : String(row.primaryBlocker),
			minStay: row.minStay == null ? null : Number(row.minStay),
			maxStay: row.maxStay == null ? null : Number(row.maxStay),
			minLeadTime: row.minLeadTime == null ? null : Number(row.minLeadTime),
			maxLeadTime: row.maxLeadTime == null ? null : Number(row.maxLeadTime),
			cta: Boolean(row.cta),
			ctd: Boolean(row.ctd),
			computedAt: new Date(row.computedAt).toISOString(),
			sourceVersion: String(row.sourceVersion ?? ""),
		}
	},
}
