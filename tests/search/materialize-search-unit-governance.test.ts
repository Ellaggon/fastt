import { beforeEach, describe, expect, it, vi } from "vitest"

const { repoMock, getFeatureFlagMock, resolveEffectivePoliciesMock } = vi.hoisted(() => ({
	repoMock: {
		resolveProductContext: vi.fn(),
		loadMaterializationInputs: vi.fn(),
		resolveSourceVersion: vi.fn(),
		getSearchUnitViewRow: vi.fn(),
		upsertSearchUnitViewRow: vi.fn(),
		resolveDefaultRatePlanIds: vi.fn(),
		resolveGuestRange: vi.fn(),
		purgeStaleSearchUnitRows: vi.fn(),
	},
	getFeatureFlagMock: vi.fn(() => false),
	resolveEffectivePoliciesMock: vi.fn(),
}))

vi.mock("@/container/search-read-model.container", () => ({
	searchReadModelRepository: repoMock,
}))

vi.mock("@/config/featureFlags", () => ({
	getFeatureFlag: getFeatureFlagMock,
}))

vi.mock("@/modules/policies/public", () => ({
	resolveEffectivePolicies: resolveEffectivePoliciesMock,
}))

import {
	configureSearchUnitMaterializationRepository,
	materializeSearchUnit,
	materializeSearchUnitRange,
} from "@/modules/search/application/use-cases/materialize-search-unit"

describe("materialize search unit governance hardening", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		getFeatureFlagMock.mockReturnValue(false)
		configureSearchUnitMaterializationRepository(repoMock)
		repoMock.resolveProductContext.mockResolvedValue({ productId: "prod-1", productType: "hotel" })
		repoMock.loadMaterializationInputs.mockResolvedValue({
			availabilityRow: { availableUnits: 2 },
			pricingRow: { finalBasePrice: 120 },
			restrictionRow: { stopSell: false, minStay: 1, cta: false, ctd: false },
		})
		repoMock.resolveSourceVersion.mockResolvedValue("v1")
		repoMock.getSearchUnitViewRow.mockResolvedValue(null)
		repoMock.upsertSearchUnitViewRow.mockResolvedValue(undefined)
		repoMock.resolveDefaultRatePlanIds.mockResolvedValue(["rp-b", "rp-a", "rp-a"])
		repoMock.resolveGuestRange.mockResolvedValue([2, 1, 2])
		repoMock.purgeStaleSearchUnitRows.mockResolvedValue(0)
		resolveEffectivePoliciesMock.mockResolvedValue({ missingCategories: [] })
	})

	it("preserves the effective price currency instead of relabelling it with the caller default", async () => {
		repoMock.loadMaterializationInputs.mockResolvedValue({
			availabilityRow: { availableUnits: 5 },
			pricingRow: { finalBasePrice: 121, currency: "BOB" },
			restrictionRow: null,
		})
		await materializeSearchUnit({
			variantId: "var-1",
			ratePlanId: "rp-1",
			date: "2026-12-04",
			occupancy: { adults: 2 },
			currency: "USD",
		})
		expect(repoMock.upsertSearchUnitViewRow).toHaveBeenCalledWith(
			expect.objectContaining({
				currency: "BOB",
				pricePerNight: 121,
				hasPrice: true,
			})
		)
	})

	it("is idempotent across repeated executions with unchanged sourceVersion", async () => {
		const input = {
			variantId: "var-1",
			ratePlanId: "rp-1",
			date: "2026-10-10",
			occupancy: { adults: 2, children: 0, infants: 0 },
			currency: "USD",
		}

		const first = await materializeSearchUnit(input)
		expect(first.updated).toBe(true)
		expect(repoMock.upsertSearchUnitViewRow).toHaveBeenCalledTimes(1)

		const persisted = repoMock.upsertSearchUnitViewRow.mock.calls[0][0]
		repoMock.getSearchUnitViewRow.mockResolvedValue({
			variantId: persisted.variantId,
			ratePlanId: persisted.ratePlanId,
			date: persisted.date,
			occupancyKey: persisted.occupancyKey,
			totalGuests: persisted.totalGuests,
			hasAvailability: persisted.hasAvailability,
			hasPrice: persisted.hasPrice,
			isAvailable: persisted.isAvailable,
			availableUnits: persisted.availableUnits,
			pricePerNight: persisted.pricePerNight,
			currency: persisted.currency,
			primaryBlocker: persisted.primaryBlocker,
			minStay: persisted.minStay,
			maxStay: persisted.maxStay,
			minLeadTime: persisted.minLeadTime,
			maxLeadTime: persisted.maxLeadTime,
			cta: persisted.cta,
			ctd: persisted.ctd,
			computedAt: new Date().toISOString(),
			sourceVersion: persisted.sourceVersion,
		})

		const second = await materializeSearchUnit(input)
		expect(second.updated).toBe(false)
		expect(repoMock.upsertSearchUnitViewRow).toHaveBeenCalledTimes(1)
	})

	it("uses canonical gap reason when coverage is missing", async () => {
		repoMock.loadMaterializationInputs.mockResolvedValue({
			availabilityRow: null,
			pricingRow: { finalBasePrice: 120 },
			restrictionRow: { stopSell: false, minStay: 1, cta: false, ctd: false },
		})

		const result = await materializeSearchUnit({
			variantId: "var-gap",
			ratePlanId: "rp-gap",
			date: "2026-10-10",
			occupancy: { adults: 1, children: 0, infants: 0 },
			currency: "USD",
		})

		expect(result.blocker).toBe("MISSING_COVERAGE")
	})

	it("uses EffectiveRestriction as the persisted commercial blocker source", async () => {
		repoMock.loadMaterializationInputs.mockResolvedValue({
			availabilityRow: { availableUnits: 2 },
			pricingRow: { finalBasePrice: 120 },
			restrictionRow: { stopSell: false, minStay: 1, cta: false, ctd: false },
		})

		const result = await materializeSearchUnit({
			variantId: "var-canonical",
			ratePlanId: "rp-canonical",
			date: "2026-10-10",
			occupancy: { adults: 1, children: 0, infants: 0 },
			currency: "USD",
		})

		const persisted = repoMock.upsertSearchUnitViewRow.mock.calls[0][0]
		expect(result.isSellable).toBe(true)
		expect("stopSell" in persisted).toBe(false)
		expect("isSellable" in persisted).toBe(false)
		expect(persisted.primaryBlocker).toBe(null)
	})

	it("does not resurrect availability stopSell when EffectiveRestriction is missing", async () => {
		repoMock.loadMaterializationInputs.mockResolvedValue({
			availabilityRow: { availableUnits: 2 },
			pricingRow: { finalBasePrice: 120 },
			restrictionRow: null,
		})

		const result = await materializeSearchUnit({
			variantId: "var-legacy",
			ratePlanId: "rp-legacy",
			date: "2026-10-10",
			occupancy: { adults: 1, children: 0, infants: 0 },
			currency: "USD",
		})

		const persisted = repoMock.upsertSearchUnitViewRow.mock.calls[0][0]
		expect(result.isSellable).toBe(true)
		expect("stopSell" in persisted).toBe(false)
		expect("isSellable" in persisted).toBe(false)
		expect(persisted.primaryBlocker).toBe(null)
	})

	it("uses tour-required policy categories without requiring hotel check-in", async () => {
		getFeatureFlagMock.mockReturnValue(true)
		repoMock.resolveProductContext.mockResolvedValue({
			productId: "prod-tour",
			productType: "tour",
		})
		resolveEffectivePoliciesMock.mockResolvedValue({ missingCategories: [] })

		const result = await materializeSearchUnit({
			variantId: "tour-slot-1",
			ratePlanId: "tour-rate-1",
			date: "2026-10-10",
			occupancy: { adults: 1, children: 0, infants: 0 },
			currency: "USD",
		})

		expect(result.isSellable).toBe(true)
		expect(resolveEffectivePoliciesMock).toHaveBeenCalledWith(
			expect.objectContaining({
				requiredCategories: ["Cancellation", "Payment", "NoShow"],
			})
		)
	})

	it("normalizes and deduplicates range materialization deterministically", async () => {
		const result = await materializeSearchUnitRange({
			variantId: "var-r",
			from: "2026-10-01",
			to: "2026-10-03",
			currency: "USD",
		})

		// dates = 2 days, rateplans = 2 unique (rp-a/rp-b), occupancies = 3 canonical combos
		expect(result.rows).toBe(12)
		expect(result.from).toBe("2026-10-01")
		expect(result.to).toBe("2026-10-03")
		expect(repoMock.upsertSearchUnitViewRow).toHaveBeenCalledTimes(12)
	})
})
