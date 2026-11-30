import { afterEach, beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({
	rows: [] as unknown[][],
	update: vi.fn(),
	audit: vi.fn(),
	execute: vi.fn(),
}))
vi.mock("@/shared/infrastructure/db/compat", async (original) => {
	const actual = await original<Record<string, unknown>>()
	const query: any = {}
	for (const name of ["from", "where"]) query[name] = () => query
	query.limit = async () => mocks.rows.shift() ?? []
	query.then = (resolve: (value: unknown[]) => void) => resolve(mocks.rows.shift() ?? [])
	const tx = {
		select: () => query,
		execute: mocks.execute,
		update: () => ({
			set: (value: unknown) => {
				mocks.update(value)
				return { where: () => ({ returning: async () => [{ id: "line" }] }) }
			},
		}),
		insert: () => ({ values: mocks.audit }),
	}
	return { ...actual, db: { ...tx, transaction: (fn: (tx: unknown) => unknown) => fn(tx) } }
})
import {
	commercialAgreementAccess,
	enableCommercialAgreementPreparation,
} from "@/modules/financial/commercial-agreement-preparation"
beforeEach(() => {
	vi.clearAllMocks()
	mocks.rows = []
	vi.stubEnv("FASTT_TOUR_AGREEMENT_MODE", "prepare")
	vi.stubEnv("FASTT_TOUR_AGREEMENT_APPROVAL_REFERENCE", "test-only")
	vi.stubEnv("FASTT_TOUR_AGREEMENT_PROVIDER_IDS", "")
})
afterEach(() => vi.unstubAllEnvs())
it("enables a persisted preparation without ever enabling enforcement", async () => {
	mocks.rows = [[{ enabledAt: new Date() }]]
	expect(await commercialAgreementAccess("provider")).toMatchObject({
		enabled: true,
		enforce: false,
	})
})
it("does not inherit preparation for an unrelated provider", async () => {
	mocks.rows = [[{ enabledAt: null }]]
	expect(await commercialAgreementAccess("other")).toMatchObject({ enabled: false, enforce: false })
})
it("keeps the off switch authoritative without reading persisted preparation", async () => {
	vi.stubEnv("FASTT_TOUR_AGREEMENT_MODE", "off")
	mocks.rows = [[{ enabledAt: new Date() }]]
	expect((await commercialAgreementAccess("provider")).enabled).toBe(false)
	expect(mocks.rows).toHaveLength(1)
})
it("persists actor and timestamp together with an audit event", async () => {
	mocks.rows = [[{ id: "line", agreementPreparationEnabledAt: null }]]
	await enableCommercialAgreementPreparation("provider", "reviewer")
	expect(mocks.update).toHaveBeenCalledWith({
		agreementPreparationEnabledAt: expect.any(Date),
		agreementPreparationEnabledByUserId: "reviewer",
	})
	expect(mocks.audit).toHaveBeenCalledWith(
		expect.objectContaining({
			providerId: "provider",
			actorUserId: "reviewer",
			action: "commercial_agreement.preparation_enabled",
			afterJson: { line: "tour", mode: "prepare", enforce: false },
		})
	)
})
it("is idempotent and does not repeat the grant or audit", async () => {
	mocks.rows = [[{ id: "line", agreementPreparationEnabledAt: new Date() }]]
	await enableCommercialAgreementPreparation("provider", "reviewer")
	expect(mocks.update).not.toHaveBeenCalled()
	expect(mocks.audit).not.toHaveBeenCalled()
})
it("refuses an absent Tours line", async () => {
	mocks.rows = [[]]
	await expect(enableCommercialAgreementPreparation("provider", "reviewer")).rejects.toThrow(
		"tour_commercial_line_required"
	)
	expect(mocks.update).not.toHaveBeenCalled()
})
