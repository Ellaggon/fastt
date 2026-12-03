import { z } from "zod"

import { logger } from "@/lib/observability/logger"
import { getFeatureFlag } from "@/config/featureFlags"
import { resolveEffectivePolicies } from "@/modules/policies/public"
import { buildOccupancyKey } from "../../domain/occupancy-key"
import { normalizeOccupancy, type Occupancy } from "@/shared/domain/occupancy"
import type { SearchUnitMaterializationRepositoryPort } from "../ports/SearchUnitMaterializationRepositoryPort"
import { resolveSearchSellability } from "../services/LegacySellabilityCompatibility"
import { getRequiredPolicyCategories } from "@/lib/policies/policy-business-contract"
export {
	SEARCH_VIEW_REASON_CODES,
	SEARCH_VIEW_SLA,
	evaluateSearchViewState,
	type SearchViewReasonCode,
	type SearchViewStateEvaluation,
	type EvaluateSearchViewStateInput,
} from "./search-view-governance"
import { SEARCH_VIEW_REASON_CODES, evaluateSearchViewState } from "./search-view-governance"

const materializeSearchUnitSchema = z.object({
	variantId: z.string().min(1),
	ratePlanId: z.string().min(1),
	date: z.string().min(1),
	occupancy: z.object({
		adults: z.number().int().min(1),
		children: z.number().int().min(0).optional(),
		infants: z.number().int().min(0).optional(),
	}),
	currency: z.string().min(1).default("USD"),
})

const materializeSearchUnitRangeSchema = z.object({
	variantId: z.string().min(1),
	ratePlanId: z.string().min(1).optional(),
	from: z.string().min(1),
	to: z.string().min(1),
	occupancies: z
		.array(
			z.object({
				adults: z.number().int().min(1),
				children: z.number().int().min(0).optional(),
				infants: z.number().int().min(0).optional(),
			})
		)
		.optional(),
	currency: z.string().min(1).default("USD"),
})

type MaterializeSearchUnitInput = z.infer<typeof materializeSearchUnitSchema>
type MaterializeSearchUnitRangeInput = z.infer<typeof materializeSearchUnitRangeSchema>

let searchUnitMaterializationRepository: SearchUnitMaterializationRepositoryPort | null = null

export function configureSearchUnitMaterializationRepository(
	repository: SearchUnitMaterializationRepositoryPort
): void {
	searchUnitMaterializationRepository = repository
}

function resolveRepository(): SearchUnitMaterializationRepositoryPort {
	if (!searchUnitMaterializationRepository) {
		throw new Error("SEARCH_UNIT_MATERIALIZATION_REPOSITORY_NOT_CONFIGURED")
	}
	return searchUnitMaterializationRepository
}

function parseDateOnly(value: string): Date {
	const raw = String(value ?? "").trim()
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
	if (!match) throw new Error(`INVALID_DATE_ONLY:${raw}`)
	const year = Number(match[1])
	const month = Number(match[2])
	const day = Number(match[3])
	const parsed = new Date(Date.UTC(year, month - 1, day))
	if (toISODateOnly(parsed) !== raw) {
		throw new Error(`INVALID_DATE_ONLY:${raw}`)
	}
	return parsed
}

function toISODateOnly(value: Date): string {
	return value.toISOString().slice(0, 10)
}

function enumerateDates(from: string, to: string): string[] {
	const normalizedFrom = toISODateOnly(parseDateOnly(from))
	const normalizedTo = toISODateOnly(parseDateOnly(to))
	const out: string[] = []
	const cursor = parseDateOnly(normalizedFrom)
	const end = parseDateOnly(normalizedTo)
	if (cursor >= end) return out
	while (cursor < end) {
		out.push(toISODateOnly(cursor))
		cursor.setUTCDate(cursor.getUTCDate() + 1)
	}
	return out
}

function stableId(params: {
	variantId: string
	ratePlanId: string
	date: string
	occupancyKey: string
}): string {
	return `suv_${params.variantId}_${params.ratePlanId}_${params.date}_${params.occupancyKey}`
}

function hasGapReason(blocker: string | null): boolean {
	return (
		blocker === SEARCH_VIEW_REASON_CODES.MISSING_COVERAGE ||
		blocker === SEARCH_VIEW_REASON_CODES.PARTIAL_COVERAGE
	)
}

function hasMaterializationDrift(params: {
	existing: Awaited<ReturnType<SearchUnitMaterializationRepositoryPort["getSearchUnitViewRow"]>>
	candidate: {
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
		sourceVersion: string
	}
}): boolean {
	const current = params.existing
	if (!current) return true
	const next = params.candidate
	return (
		current.variantId !== next.variantId ||
		current.ratePlanId !== next.ratePlanId ||
		current.date !== next.date ||
		current.occupancyKey !== next.occupancyKey ||
		current.totalGuests !== next.totalGuests ||
		current.hasAvailability !== next.hasAvailability ||
		current.hasPrice !== next.hasPrice ||
		current.isAvailable !== next.isAvailable ||
		current.availableUnits !== next.availableUnits ||
		(current.pricePerNight ?? null) !== (next.pricePerNight ?? null) ||
		current.currency !== next.currency ||
		(current.primaryBlocker ?? null) !== (next.primaryBlocker ?? null) ||
		(current.minStay ?? null) !== (next.minStay ?? null) ||
		(current.maxStay ?? null) !== (next.maxStay ?? null) ||
		(current.minLeadTime ?? null) !== (next.minLeadTime ?? null) ||
		(current.maxLeadTime ?? null) !== (next.maxLeadTime ?? null) ||
		current.cta !== next.cta ||
		current.ctd !== next.ctd ||
		current.sourceVersion !== next.sourceVersion
	)
}

function buildDefaultOccupancyCombinations(input?: {
	maxOccupancy?: number | null
	maxAdults?: number | null
	maxChildren?: number | null
}): Occupancy[] {
	const required: Occupancy[] = [
		{ adults: 1, children: 0, infants: 0 },
		{ adults: 2, children: 0, infants: 0 },
		{ adults: 1, children: 1, infants: 0 },
		{ adults: 2, children: 1, infants: 0 },
		{ adults: 3, children: 0, infants: 0 },
	]
	const maxOccupancy = Math.max(1, Number(input?.maxOccupancy ?? 4))
	const maxAdults = Math.max(1, Number(input?.maxAdults ?? maxOccupancy))
	const maxChildren = Math.max(0, Number(input?.maxChildren ?? Math.min(2, maxOccupancy - 1)))
	const out: Occupancy[] = []
	const seen = new Set<string>()
	const push = (raw: Occupancy) => {
		const normalized = normalizeOccupancy(raw)
		if (normalized.adults + normalized.children > maxOccupancy) return
		const key = buildOccupancyKey(normalized)
		if (seen.has(key)) return
		seen.add(key)
		out.push(normalized)
	}
	for (const entry of required) push(entry)
	for (let adults = 1; adults <= maxAdults; adults += 1) {
		for (let children = 0; children <= maxChildren; children += 1) {
			push({ adults, children, infants: 0 })
		}
	}
	return out.slice(0, 8)
}

export async function materializeSearchUnit(
	input: MaterializeSearchUnitInput
): Promise<{ updated: boolean; isSellable: boolean; blocker: string | null }> {
	const repository = resolveRepository()
	const parsed = materializeSearchUnitSchema.parse(input)
	const normalizedDate = toISODateOnly(parseDateOnly(parsed.date))
	const productContext = await repository.resolveProductContext(parsed.variantId)
	if (!productContext?.productId) {
		return { updated: false, isSellable: false, blocker: "MISSING_VARIANT" }
	}
	const productId = productContext.productId

	const occupancy = normalizeOccupancy(parsed.occupancy)
	const occupancyKey = buildOccupancyKey(occupancy)

	const { availabilityRow, pricingRow, restrictionRow } =
		await repository.loadMaterializationInputs({
			variantId: parsed.variantId,
			ratePlanId: parsed.ratePlanId,
			date: normalizedDate,
			occupancyKey,
		})

	const hasAvailability = availabilityRow != null
	const hasPrice =
		pricingRow?.finalBasePrice != null && Number.isFinite(Number(pricingRow.finalBasePrice))
	const availableUnits = Math.max(0, Number(availabilityRow?.availableUnits ?? 0))
	const sellability = resolveSearchSellability({
		restrictionRow,
		availabilityRow,
	})
	if (sellability.usedMissingEffectiveRestrictionCompatibility) {
		logger.info("search.sellability_missing_effective_restriction_compatibility", {
			variantId: parsed.variantId,
			ratePlanId: parsed.ratePlanId,
			date: normalizedDate,
			compatibility: "EffectiveRestriction missing row treated as no commercial restriction",
			nextOwner: "EffectiveRestriction",
		})
	}
	const stopSell = sellability.stopSell
	const minStay = sellability.minStay
	const maxStay = sellability.maxStay
	const minLeadTime = sellability.minLeadTime
	const maxLeadTime = sellability.maxLeadTime
	const cta = sellability.cta
	const ctd = sellability.ctd

	const isSellable = hasAvailability && hasPrice && !stopSell && availableUnits > 0
	const isAvailable = hasAvailability && availableUnits > 0

	let policyBlocked = false
	const policyBlockerEnabled = getFeatureFlag("SEARCH_POLICY_BLOCKER_ENABLED")
	if (policyBlockerEnabled && isSellable) {
		const requiredCategories = [...getRequiredPolicyCategories(productContext.productType)]
		try {
			if (!requiredCategories.length) {
				policyBlocked = true
			} else {
				const resolvedPolicies = await resolveEffectivePolicies({
					productId,
					variantId: parsed.variantId,
					ratePlanId: parsed.ratePlanId,
					checkIn: normalizedDate,
					requiredCategories,
					onMissingCategory: "return_null",
				})
				policyBlocked = resolvedPolicies.missingCategories.length > 0
			}
		} catch (error) {
			logger.warn("search.materialize.policy_resolution_failed", {
				variantId: parsed.variantId,
				ratePlanId: parsed.ratePlanId,
				date: normalizedDate,
				message: error instanceof Error ? error.message : String(error),
			})
		}
	}

	const blocker = !hasAvailability
		? SEARCH_VIEW_REASON_CODES.MISSING_COVERAGE
		: stopSell
			? "STOP_SELL"
			: availableUnits <= 0
				? "NO_CAPACITY"
				: !hasPrice
					? "MISSING_PRICE"
					: policyBlocked
						? "POLICY_BLOCKED"
						: null
	const sourceVersion = await repository.resolveSourceVersion({
		variantId: parsed.variantId,
		ratePlanId: parsed.ratePlanId,
		date: normalizedDate,
		occupancyKey,
	})
	const candidateRow = {
		variantId: parsed.variantId,
		productId,
		ratePlanId: parsed.ratePlanId,
		date: normalizedDate,
		occupancyKey,
		totalGuests: occupancy.adults + occupancy.children,
		hasAvailability,
		hasPrice,
		isAvailable,
		availableUnits,
		pricePerNight: hasPrice ? Number(pricingRow?.finalBasePrice ?? 0) : null,
		currency: pricingRow?.currency ?? parsed.currency,
		primaryBlocker: blocker,
		minStay,
		maxStay,
		minLeadTime,
		maxLeadTime,
		cta,
		ctd,
		sourceVersion,
	}
	const existingRow = await repository.getSearchUnitViewRow({
		variantId: parsed.variantId,
		ratePlanId: parsed.ratePlanId,
		date: normalizedDate,
		occupancyKey,
	})
	if (!hasMaterializationDrift({ existing: existingRow, candidate: candidateRow })) {
		return {
			updated: false,
			isSellable: isSellable && !policyBlocked,
			blocker,
		}
	}

	await repository.upsertSearchUnitViewRow({
		id: stableId({
			variantId: parsed.variantId,
			ratePlanId: parsed.ratePlanId,
			date: normalizedDate,
			occupancyKey,
		}),
		...candidateRow,
		computedAt: new Date(),
	})

	return {
		updated: true,
		isSellable: isSellable && !policyBlocked,
		blocker,
	}
}

export async function materializeSearchUnitRange(
	input: MaterializeSearchUnitRangeInput
): Promise<{ rows: number; variantId: string; from: string; to: string }> {
	const repository = resolveRepository()
	const parsed = materializeSearchUnitRangeSchema.parse(input)
	const normalizedFrom = toISODateOnly(parseDateOnly(parsed.from))
	const normalizedTo = toISODateOnly(parseDateOnly(parsed.to))
	const dates = enumerateDates(parsed.from, parsed.to)
	if (dates.length === 0) {
		return { rows: 0, variantId: parsed.variantId, from: normalizedFrom, to: normalizedTo }
	}

	const ratePlanIds = parsed.ratePlanId
		? [parsed.ratePlanId]
		: await repository.resolveDefaultRatePlanIds(parsed.variantId)
	const normalizedRatePlanIds = [
		...new Set(ratePlanIds.map((id) => String(id).trim()).filter(Boolean)),
	].sort((a, b) => a.localeCompare(b))
	if (!normalizedRatePlanIds.length) {
		logger.warn("search_unit_view_materialization_skipped", {
			variantId: parsed.variantId,
			reason: "missing_default_rateplan",
			from: normalizedFrom,
			to: normalizedTo,
		})
		return { rows: 0, variantId: parsed.variantId, from: normalizedFrom, to: normalizedTo }
	}

	const occupancyCombinations = parsed.occupancies
		? parsed.occupancies.map((occupancy) => normalizeOccupancy(occupancy))
		: repository.resolveOccupancyCombinations
			? (await repository.resolveOccupancyCombinations(parsed.variantId)).map((occupancy) =>
					normalizeOccupancy(occupancy)
				)
			: buildDefaultOccupancyCombinations(
					repository.resolveGuestRange
						? {
								maxOccupancy: Math.max(
									...(await repository.resolveGuestRange(parsed.variantId)).map((value) =>
										Number(value)
									),
									1
								),
							}
						: undefined
				)
	let rows = 0
	let coveredRows = 0
	let gapRows = 0
	const work = normalizedRatePlanIds.flatMap((ratePlanId) =>
		dates.flatMap((date) =>
			occupancyCombinations.map((occupancy) => ({ ratePlanId, date, occupancy }))
		)
	)
	const configuredConcurrency = Number(process.env.SEARCH_UNIT_MATERIALIZATION_CONCURRENCY ?? 4)
	const concurrency = Math.max(
		1,
		Math.min(
			8,
			Number.isFinite(configuredConcurrency) ? Math.floor(configuredConcurrency) : 4,
			work.length
		)
	)
	let nextWorkIndex = 0

	// Each row is independent; bounded workers reduce remote round trips without
	// exhausting the database connection pool during a mutation fan-out.
	const materializeWorker = async () => {
		while (nextWorkIndex < work.length) {
			const item = work[nextWorkIndex]
			nextWorkIndex += 1
			const result = await materializeSearchUnit({
				variantId: parsed.variantId,
				ratePlanId: item.ratePlanId,
				date: item.date,
				occupancy: item.occupancy,
				currency: parsed.currency,
			})
			if (hasGapReason(result.blocker)) gapRows += 1
			else coveredRows += 1
			rows += 1
		}
	}

	await Promise.all(Array.from({ length: concurrency }, () => materializeWorker()))
	const completedAt = new Date()
	const rangeState = evaluateSearchViewState({
		totalExpectedRows: rows,
		coveredRows,
		lastMaterializedAt: completedAt,
	})

	logger.info("search_unit_view_materialized_range", {
		variantId: parsed.variantId,
		ratePlanIds: normalizedRatePlanIds,
		from: normalizedFrom,
		to: normalizedTo,
		rows,
		coveredRows,
		gapRows,
		coverageRatio: rangeState.coverageRatio,
		coverageReasons: rangeState.reasonCodes,
	})

	return { rows, variantId: parsed.variantId, from: normalizedFrom, to: normalizedTo }
}

export async function purgeStaleSearchUnitRows(params?: {
	maxAgeMinutes?: number
}): Promise<{ removed: number; maxAgeMinutes: number }> {
	const repository = resolveRepository()
	const maxAgeMinutes = Math.max(1, Number(params?.maxAgeMinutes ?? 30))
	const cutoff = new Date(Date.now() - maxAgeMinutes * 60_000)
	const removed = await repository.purgeStaleSearchUnitRows(cutoff)
	logger.info("search_unit_view_purged_stale_rows", {
		removed,
		maxAgeMinutes,
		cutoff,
	})
	return { removed, maxAgeMinutes }
}
