import { afterEach, beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ policy: vi.fn(), agreement: vi.fn() }))
vi.mock("@/shared/infrastructure/db/compat", async (original) => ({
	...(await original<Record<string, unknown>>()),
	db: {
		select: () => {
			const q = {
				from: () => q,
				leftJoin: () => q,
				where: () => q,
				limit: () => q,
				then: (resolve: (rows: unknown) => unknown) =>
					Promise.resolve([
						{
							productType: "tour",
							tourProductId: "tour",
							experienceFormat: "guided_tour",
							formatContractVersion: 1,
							countryCode: "BO",
						},
					]).then(resolve),
			}
			return q
		},
	},
}))
vi.mock("@/lib/provider-holder-profile", () => ({
	readProviderHolderProfile: async () => ({
		holderType: "entidad",
		holderCountry: "BO",
		declarationStatus: "verified",
	}),
}))
vi.mock("@/lib/provider-documents", () => ({ listProviderDocuments: async () => [] }))
vi.mock("@/lib/tours/tour-compliance-context", () => ({
	readTourComplianceContext: async () => null,
	storedTourActivityClasses: () => [],
}))
vi.mock("@/lib/verification/commercial-lines", () => ({
	readProviderCommercialLineState: async () => ({ lines: [] }),
	collectionModelForCommercialLine: () => "property_collect",
	commercialLineForProductType: () => "tour",
}))
vi.mock("@/lib/commercial-policy/read", () => ({ diagnoseCommercialPolicy: mocks.policy }))
vi.mock("@/modules/financial/commercial-agreements", async (original) => ({
	...(await original<Record<string, unknown>>()),
	commercialAgreementStatus: mocks.agreement,
}))
import { assertProductCommercialCapability } from "@/lib/commercial-policy/enforcement"
const params = {
	providerId: "provider",
	productId: "tour",
	capability: "booking" as const,
	forceForTour: true,
}
function ready() {
	return {
		policyStatus: "supported",
		capabilities: {
			publish: true,
			booking: true,
			collect_payment: false,
			payout: false,
			integrations: true,
		},
		capabilityStates: {
			publish: "allowed",
			booking: "allowed",
			collect_payment: "blocked",
			payout: "blocked",
			integrations: "allowed",
		},
		blockers: [],
		satisfiedRequirements: [],
		policyVersionIds: [],
	}
}
beforeEach(() => {
	vi.resetAllMocks()
	vi.stubEnv("FASTT_ENFORCE_COMMERCIAL_POLICY", "1")
	vi.stubEnv("FASTT_TOUR_AGREEMENT_MODE", "enforce")
	vi.stubEnv("FASTT_TOUR_AGREEMENT_PROVIDER_IDS", "provider")
	vi.stubEnv("FASTT_TOUR_AGREEMENT_APPROVAL_REFERENCE", "synthetic-only")
	mocks.policy.mockImplementation(async () => ready())
	mocks.agreement.mockResolvedValue({ state: "acceptance_required", agreement: null })
})
afterEach(() => vi.unstubAllEnvs())
it("requires an agreement for new bookings with real enforcement enabled", async () => {
	await expect(assertProductCommercialCapability(params)).rejects.toThrow(
		"COMMERCIAL_POLICY_BLOCKED"
	)
})
it("does not retroactively require an agreement for a persisted hold without that snapshot", async () => {
	await expect(
		assertProductCommercialCapability({ ...params, existingHold: { hasAgreementSnapshot: false } })
	).resolves.toBeUndefined()
})
it("still checks agreements for holds that captured one and for all publications", async () => {
	await expect(
		assertProductCommercialCapability({ ...params, existingHold: { hasAgreementSnapshot: true } })
	).rejects.toThrow("COMMERCIAL_POLICY_BLOCKED")
	await expect(
		assertProductCommercialCapability({
			...params,
			capability: "publish",
			existingHold: { hasAgreementSnapshot: false },
		})
	).rejects.toThrow("COMMERCIAL_POLICY_BLOCKED")
})
it.each([false, true])(
	"preserves operational evidence blockers (agreement snapshot=%s)",
	async (hasAgreementSnapshot) => {
		mocks.agreement.mockResolvedValue({ state: "active", agreement: {} })
		mocks.policy.mockImplementation(async () => ({
			...ready(),
			capabilities: { ...ready().capabilities, booking: false },
			blockers: [
				{ id: "requirement_insurance", capabilities: ["booking"], action: "Completa el seguro" },
			],
		}))
		await expect(
			assertProductCommercialCapability({ ...params, existingHold: { hasAgreementSnapshot } })
		).rejects.toMatchObject({
			details: { blockers: [expect.objectContaining({ id: "requirement_insurance" })] },
		})
		if (!hasAgreementSnapshot) expect(mocks.agreement).not.toHaveBeenCalled()
	}
)
it("allows a current agreement without bypassing policy requirements", async () => {
	mocks.agreement.mockResolvedValue({ state: "active", agreement: {} })
	await expect(assertProductCommercialCapability(params)).resolves.toBeUndefined()
})
it.each(["expired", "not_started", "review_required", "acceptance_required", "disabled"])(
	"blocks publication and new bookings when agreement is %s",
	async (state) => {
		mocks.agreement.mockResolvedValue({ state, agreement: { termsJson: {} } })
		for (const capability of ["publish", "booking"] as const)
			await expect(
				assertProductCommercialCapability({ ...params, capability })
			).rejects.toMatchObject({
				details: { blockers: [expect.objectContaining({ id: `agreement_${state}` })] },
			})
	}
)
it("does not impose the new requirement outside its cohort or after rollback", async () => {
	vi.stubEnv("FASTT_TOUR_AGREEMENT_PROVIDER_IDS", "other-provider")
	await expect(assertProductCommercialCapability(params)).resolves.toBeUndefined()
	vi.stubEnv("FASTT_TOUR_AGREEMENT_PROVIDER_IDS", "provider")
	vi.stubEnv("FASTT_TOUR_AGREEMENT_MODE", "off")
	await expect(assertProductCommercialCapability(params)).resolves.toBeUndefined()
	expect(mocks.agreement).not.toHaveBeenCalled()
})
