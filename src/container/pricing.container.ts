import { adaptPriceRule } from "../modules/pricing/domain/adapters/adapter.priceRule"
import { PromotionEngine } from "../modules/pricing/domain/promotions/PromotionEngine"
import { ensurePricingCoverage } from "../modules/pricing/application/use-cases/ensure-pricing-coverage"

import {
	createGetVariantByIdQuery,
	createGetRatePlanByIdQuery,
	createListRatePlansByVariantQuery,
	createListRatePlansByProviderQuery,
} from "../modules/pricing/application/queries"
import { createResolveRatePlanPricingContext } from "../modules/pricing/application/use-cases/rate-plan-pricing-surface"
import { PricingRepository } from "../modules/pricing/infrastructure/repositories/PricingRepository"
import { RatePlanRepository } from "../modules/pricing/infrastructure/repositories/RatePlanRepository"
import { VariantRepository } from "../modules/pricing/infrastructure/repositories/VariantRepository"
import { PriceRuleRepository } from "../modules/pricing/infrastructure/repositories/PriceRuleRepository"
import { EffectivePricingRepository } from "../modules/pricing/infrastructure/repositories/EffectivePricingRepository"
import { RatePlanCommandRepository } from "../modules/pricing/infrastructure/repositories/RatePlanCommandRepository"
import { RatePlanQueryRepository } from "../modules/pricing/infrastructure/repositories/RatePlanQueryRepository"
import { BaseRateRepository } from "../modules/pricing/infrastructure/repositories/BaseRateRepository"
import { PriceRuleCommandRepository } from "../modules/pricing/infrastructure/repositories/PriceRuleCommandRepository"
import { PriceRuleQueryRepository } from "../modules/pricing/infrastructure/repositories/PriceRuleQueryRepository"
import { RatePlanOwnerContextRepository } from "../modules/pricing/infrastructure/repositories/RatePlanOwnerContextRepository"
import { RatePlanPricingContextRepository } from "../modules/pricing/infrastructure/repositories/RatePlanPricingContextRepository"
import { RatePlanPricingReadRepository } from "../modules/pricing/infrastructure/repositories/RatePlanPricingReadRepository"
import { PricingRuleCommandService } from "../modules/pricing/application/use-cases/pricing-rule-command-service"
import { PricingBulkJobService } from "../modules/pricing/application/use-cases/pricing-bulk-job-service"
import { PricingBulkJobRepository } from "../modules/pricing/infrastructure/repositories/PricingBulkJobRepository"
import { createCommercialPriceRule } from "@/lib/commercial-rules/commercialRulesRepository"
import { listRulesByRatePlan } from "@/lib/pricing/rules-v2"
import { invalidatePricingBatch } from "@/lib/cache/invalidation"
import {
	enqueueProviderIncrementalAriChange,
	enqueueProviderIncrementalAriChangeSoft,
} from "@/lib/channel-manager/channel-manager-incremental-queue"

// ---- Infrastructure singletons ----
export const pricingRepository = new PricingRepository()
export const effectivePricingRepository = new EffectivePricingRepository()
export const ratePlanRepository = new RatePlanRepository()
export const variantRepository = new VariantRepository()
export const priceRuleRepository = new PriceRuleRepository()
export const ratePlanCommandRepository = new RatePlanCommandRepository()
export const ratePlanQueryRepository = new RatePlanQueryRepository()
export const baseRateRepository = new BaseRateRepository()
export const priceRuleCommandRepository = new PriceRuleCommandRepository()
export const priceRuleQueryRepository = new PriceRuleQueryRepository()
export const ratePlanOwnerContextRepository = new RatePlanOwnerContextRepository()
export const ratePlanPricingContextRepository = new RatePlanPricingContextRepository()
export const ratePlanPricingReadRepository = new RatePlanPricingReadRepository()
export const pricingBulkJobRepository = new PricingBulkJobRepository()

export const pricingRuleCommandService = new PricingRuleCommandService({
	getPricingSummary: (ratePlanId) =>
		ratePlanPricingReadRepository.getRatePlanPricingSummary(ratePlanId),
	getFallbackCurrency: (ratePlanId) => effectivePricingRepository.getFallbackCurrency(ratePlanId),
	listRules: listRulesByRatePlan,
	createRule: createCommercialPriceRule,
	rematerialize: async ({ variantId, ratePlanId, from, to, occupancy, fallbackCurrency }) => {
		const { variantManagementRepository } = await import("./catalog.container")
		const result = await ensurePricingCoverage(
			{
				pricingRepo: pricingRepository,
				variantRepo: variantManagementRepository,
				effectivePricingRepo: effectivePricingRepository,
			},
			{
				variantId,
				ratePlanId,
				from,
				to,
				recomputeExisting: true,
				occupancy,
				fallbackCurrency,
			}
		)
		// Complete the write-side projection before the durable job checkpoints it.
		const { materializeSearchUnitRange } = await import("@/modules/search/public")
		await materializeSearchUnitRange({
			variantId,
			ratePlanId,
			from,
			to,
			occupancies: occupancy ? [occupancy] : undefined,
			currency:
				fallbackCurrency ?? (await effectivePricingRepository.getFallbackCurrency(ratePlanId)),
		})
		return result
	},
	invalidatePricingBatch: ({ variantIds, ratePlanIds }) =>
		invalidatePricingBatch({ variantIds, ratePlanIds }),
	enqueueAri: ({ variantIds, ratePlanIds, from, toExclusive, idempotencyScope, critical }) => {
		const input = {
			domain: "rates_restrictions" as const,
			variantIds,
			ratePlanIds,
			from,
			toExclusive,
			idempotencyScope,
		}
		return critical
			? enqueueProviderIncrementalAriChange(input)
			: enqueueProviderIncrementalAriChangeSoft(input)
	},
})

export const pricingBulkJobService = new PricingBulkJobService(pricingBulkJobRepository)

// ---- Engine singletons ----
export const promotionEngine = new PromotionEngine()

// ---- Wired read queries ----
export const getVariantById = createGetVariantByIdQuery({ repo: variantRepository })
export const getRatePlanById = createGetRatePlanByIdQuery({ repo: ratePlanQueryRepository })
export const listRatePlansByVariant = createListRatePlansByVariantQuery({
	repo: ratePlanQueryRepository,
})
export const listRatePlansByProvider = createListRatePlansByProviderQuery({
	repo: ratePlanQueryRepository,
})
export const resolveRatePlanPricingContext = createResolveRatePlanPricingContext({
	repo: ratePlanPricingContextRepository,
})

// ---- Helpers (used by other containers) ----
export { adaptPriceRule }
