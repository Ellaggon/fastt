import { beforeEach, expect, it, vi } from "vitest"
import type { APIContext } from "astro"
const mocks = vi.hoisted(() => ({ auth: vi.fn(), mfa: vi.fn(), command: vi.fn() }))
vi.mock("@/lib/auth/internal-authorization", () => ({ requireInternalPermission: mocks.auth }))
vi.mock("@/lib/auth/internal-step-up", () => ({ requireRecentInternalAuthentication: mocks.mfa }))
vi.mock(
	"@/modules/financial/infrastructure/repositories/CommercialAgreementTemplateGovernanceRepository",
	async (original) => ({
		...(await original<Record<string, unknown>>()),
		governAgreementTemplate: mocks.command,
	})
)
import { POST } from "@/pages/api/admin/commercial-agreement-template-governance"
function request(input: unknown) {
	return {
		request: new Request(
			"http://localhost:4321/api/admin/commercial-agreement-template-governance",
			{
				method: "POST",
				headers: { "Origin": "http://localhost:4321", "Content-Type": "application/json" },
				body: JSON.stringify(input),
			}
		),
	} as APIContext
}
beforeEach(() => {
	vi.resetAllMocks()
	mocks.auth.mockResolvedValue({ user: { id: "synthetic-reviewer" } })
	mocks.command.mockResolvedValue({ id: "synthetic-template", status: "draft", revision: 1 })
})
it.each([
	["policy", "commercial_policy.policy.approve"],
	["finance", "commercial_policy.finance.approve"],
	["tour_operations", "commercial_policy.tour_operations.approve"],
])("checks the %s approval permission", async (area, permission) => {
	expect(
		(
			await POST(
				request({
					action: "approve",
					templateId: "synthetic-template",
					expectedRevision: 1,
					area,
					reference: "synthetic-reference",
				})
			)
		).status
	).toBe(200)
	expect(mocks.auth).toHaveBeenCalledWith(expect.any(Request), permission, { type: "global" })
	expect(mocks.mfa).toHaveBeenCalledOnce()
})
it("requires explicit publication permission, confirmation and fresh MFA", async () => {
	const input = {
		action: "publish",
		templateId: "synthetic-template",
		expectedRevision: 1,
		confirmed: true,
	}
	mocks.mfa.mockRejectedValueOnce(new Response(null, { status: 401 }))
	expect((await POST(request(input))).status).toBe(401)
	expect(mocks.command).not.toHaveBeenCalled()
	expect((await POST(request({ ...input, confirmed: false }))).status).toBe(422)
	expect((await POST(request(input))).status).toBe(200)
	expect(mocks.auth).toHaveBeenCalledWith(expect.any(Request), "policy.publish", { type: "global" })
})
