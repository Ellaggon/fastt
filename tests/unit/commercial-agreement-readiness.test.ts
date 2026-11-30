import { beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ transaction: vi.fn() }))
vi.mock("@/shared/infrastructure/db/compat", () => ({
	db: { transaction: mocks.transaction }, and: vi.fn(), eq: vi.fn(), gt: vi.fn(), isNull: vi.fn(),
}))
vi.mock("@/modules/financial/infrastructure/repositories/CommercialAgreementRepository", () => ({
	readCommercialAgreementIdentity: vi.fn(), AgreementError: class extends Error {},
}))
vi.mock("@/modules/financial/infrastructure/repositories/CommercialAgreementSignerRepository", () => ({ verifySigningAuthorization: vi.fn() }))
vi.mock("@/modules/financial/infrastructure/repositories/CommercialAgreementTemplateRepository", () => ({ AgreementTemplateError: class extends Error {} }))
import { readCommercialAgreementReadiness } from "@/modules/financial/infrastructure/repositories/CommercialAgreementReadinessRepository"
import type { AgreementRow } from "@/modules/financial/commercial-agreements"

beforeEach(() => vi.clearAllMocks())
const base = { providerId: "synthetic-provider", enabled: false, readFailed: false, agreements: [] as AgreementRow[], validity: "acceptance_required", collectionModel: "property_collect" }
it("does not touch new tables in a disabled deployment", async () => {
	expect(await readCommercialAgreementReadiness(base)).toMatchObject({ code: "disabled", canPrepare: false })
	expect(mocks.transaction).not.toHaveBeenCalled()
})
it("does not convert a read error into an empty catalogue", async () => {
	expect(await readCommercialAgreementReadiness({ ...base, enabled: true, readFailed: true })).toMatchObject({ code: "read_failed", canPrepare: false })
	expect(mocks.transaction).not.toHaveBeenCalled()
})
it("preserves legacy intake without starting generation or changing its state", async () => {
	const row = { id: "synthetic-old-request", version: 1, status: "requested", termsJson: null } as AgreementRow
	expect(await readCommercialAgreementReadiness({ ...base, enabled: true, agreements: [row] })).toMatchObject({ code: "legacy_requested", owner: "fastt" })
	expect(row.status).toBe("requested")
	expect(mocks.transaction).not.toHaveBeenCalled()
})
