import { beforeEach, expect, it, vi } from "vitest"
import type { APIContext } from "astro"
const mocks = vi.hoisted(() => ({ authorize: vi.fn(), mfa: vi.fn(), save: vi.fn(), list: vi.fn() }))
vi.mock("@/lib/auth/internal-authorization", () => ({ requireInternalPermission: mocks.authorize }))
vi.mock("@/lib/auth/internal-step-up", () => ({ requireRecentInternalAuthentication: mocks.mfa }))
vi.mock(
	"@/modules/financial/infrastructure/repositories/CommercialAgreementTemplateRepository",
	() => ({
		AgreementTemplateError: class extends Error {},
		requireAgreementTemplateCatalogue: () => {},
		saveAgreementTemplateDraft: mocks.save,
		listAgreementTemplates: mocks.list,
	})
)
import { GET, POST } from "@/pages/api/admin/commercial-agreement-templates"
const request = (body = "{}", origin = "http://localhost:4321") =>
	({
		request: new Request("http://localhost:4321/api/admin/commercial-agreement-templates", {
			method: "POST",
			headers: { "Origin": origin, "Content-Type": "application/json" },
			body,
		}),
		url: new URL("http://localhost:4321/api/admin/commercial-agreement-templates"),
	}) as APIContext
beforeEach(() => {
	vi.resetAllMocks()
	mocks.authorize.mockResolvedValue({ user: { id: "test-admin" } })
	mocks.save.mockResolvedValue({ id: "test-draft", revision: 1 })
})
it("requires global financial permission and MFA before saving a draft", async () => {
	const response = await POST(request('{"draft":{},"expectedRevision":0}'))
	expect(mocks.authorize).toHaveBeenCalledWith(
		expect.any(Request),
		"commercial_policy.finance.approve",
		{ type: "global" }
	)
	expect(mocks.mfa).toHaveBeenCalledOnce()
	expect(mocks.save).toHaveBeenCalledWith({ draft: {}, expectedRevision: 0 }, "test-admin")
	expect(await response.json()).toMatchObject({
		ok: true,
		id: "test-draft",
		revision: 1,
		status: "draft",
	})
	expect(response.headers.get("cache-control")).toBe("no-store")
})
it("does not save when authorization or MFA fails", async () => {
	mocks.authorize.mockRejectedValueOnce(new Response(null, { status: 403 }))
	expect((await POST(request())).status).toBe(403)
	mocks.mfa.mockRejectedValueOnce(new Response(null, { status: 428 }))
	expect((await POST(request())).status).toBe(428)
	expect(mocks.save).not.toHaveBeenCalled()
})
it("rejects cross-origin writes before authorization", async () => {
	expect((await POST(request("{}", "https://external.test"))).status).toBe(403)
	expect(mocks.authorize).not.toHaveBeenCalled()
})
it("handles malformed JSON without saving", async () => {
	expect((await POST(request("{"))).status).toBe(422)
	expect(mocks.save).not.toHaveBeenCalled()
})
it("reads a paginated catalogue without caching contract data", async () => {
	mocks.list.mockResolvedValue({ items: [], page: 1, hasMore: false })
	const result = await GET(request())
	expect(mocks.list).toHaveBeenCalledWith(1)
	expect(result.headers.get("cache-control")).toBe("no-store")
})
