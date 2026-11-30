import { afterEach, beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ rows: [] as unknown[][], access: vi.fn(), selects: vi.fn() }))
vi.mock("@/modules/financial/commercial-agreement-preparation", () => ({
	commercialAgreementAccess: mocks.access,
}))
vi.mock("@/shared/infrastructure/db/compat", async (original) => {
	const actual = await original<Record<string, unknown>>()
	return {
		...actual,
		db: {
			transaction: (callback: any) =>
				callback({
					select: () => {
						mocks.selects()
						const rows = mocks.rows.shift() ?? []
						const query: any = {
							from: () => query,
							where: () => query,
							then: (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject),
						}
						return query
					},
				}),
		},
	}
})
import { readCommonAgreementTemplate } from "@/modules/financial/infrastructure/repositories/CommonAgreementTemplateRepository"
const template = {
	key: "synthetic",
	version: 1,
	label: "Synthetic common template",
	status: "published",
	scope: {
		line: "tour",
		contractCountry: "BO",
		collectionModel: "property_collect",
		holderTypes: ["entidad"],
		language: "es",
	},
	terms: {
		commissionPercent: 12,
		currency: "BOB",
		effectiveFrom: "2020-01-01",
		effectiveTo: "2099-12-31",
		commissionBase: "Synthetic commission base for tests only",
		paymentTiming: "Synthetic timing",
		cancellationTerms: "Synthetic cancellation conditions only",
		settlementTerms: "Synthetic settlement conditions only",
		fiscalResponsibilities: "Synthetic fiscal responsibilities only",
		fullTerms: "Synthetic full terms only. ".repeat(8),
		documentReference: "synthetic-only",
	},
	publication: {
		approvedBy: "synthetic-reviewer",
		approvalReference: "synthetic-reference",
		approvedAt: "2020-01-01T00:00:00Z",
		publishedAt: "2020-01-01T00:00:00Z",
	},
}
const fixtures = (payloads: unknown[] = [template]) => [
	[{ holderCountry: "BO", holderType: "entidad" }],
	[{ line: "tour", collectionModel: "property_collect" }],
	[{ timezone: "America/La_Paz" }],
	[{ legalName: "Synthetic supplier" }],
	payloads.map((payload) => ({ payload })),
]
beforeEach(() => {
	vi.clearAllMocks()
	vi.stubEnv("FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED", "true")
	mocks.access.mockResolvedValue({ enabled: true })
	mocks.rows = fixtures()
})
afterEach(() => vi.unstubAllEnvs())
it("selects published common terms before any individual proposal exists", async () => {
	expect(await readCommonAgreementTemplate("provider")).toMatchObject({
		status: "selected",
		sellerName: "Synthetic supplier",
		template: { key: "synthetic" },
	})
})
it("does not read the catalogue for an unavailable rollout", async () => {
	mocks.access.mockResolvedValue({ enabled: false })
	expect(await readCommonAgreementTemplate("provider")).toEqual({ status: "disabled" })
	expect(mocks.selects).not.toHaveBeenCalled()
})
it("does not expose a draft as offered conditions", async () => {
	mocks.rows = fixtures([{ ...template, status: "draft" }])
	expect(await readCommonAgreementTemplate("provider")).toEqual({ status: "not_configured" })
})
it("fails closed on overlapping templates or another holder scope", async () => {
	mocks.rows = fixtures([template, { ...template, key: "other" }])
	expect(await readCommonAgreementTemplate("provider")).toEqual({ status: "conflict" })
	mocks.rows = fixtures([
		{ ...template, scope: { ...template.scope, holderTypes: ["persona_natural"] } },
	])
	expect(await readCommonAgreementTemplate("provider")).toEqual({ status: "not_configured" })
})
