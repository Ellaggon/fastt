import { beforeEach, expect, it, vi } from "vitest"
import type { APIContext } from "astro"
const mocks = vi.hoisted(() => ({
	user: vi.fn(),
	admin: vi.fn(),
	mfa: vi.fn(),
	create: vi.fn(),
	confirm: vi.fn(),
	revoke: vi.fn(),
}))
vi.mock("@/lib/auth/requireAuth", () => ({ requireAuth: mocks.user }))
vi.mock("@/lib/auth/internal-authorization", () => ({ requireInternalPermission: mocks.admin }))
vi.mock("@/lib/auth/internal-step-up", () => ({
	requireRecentSessionAuthentication: mocks.mfa,
	requireRecentInternalAuthentication: mocks.mfa,
}))
vi.mock(
	"@/modules/financial/infrastructure/repositories/AgreementRepresentativeAccessRepository",
	async (original) => ({
		...(await original<Record<string, unknown>>()),
		createRepresentativeAccess: mocks.create,
		confirmRepresentativeAccess: mocks.confirm,
		revokeRepresentativeAccess: mocks.revoke,
	})
)
import { POST as create, DELETE as revoke } from "@/pages/api/admin/agreement-representative-access"
import { POST as confirm } from "@/pages/api/agreements/confirm"
const request = (body: unknown, method = "POST", origin = "http://localhost") =>
	({
		request: new Request("http://localhost/api/agreements", {
			method,
			headers: { origin, "Content-Type": "application/json" },
			body: JSON.stringify(body),
		}),
	}) as APIContext
beforeEach(() => {
	vi.resetAllMocks()
	mocks.user.mockResolvedValue({ id: "signer", email: "signer@example.test" })
	mocks.admin.mockResolvedValue({ user: { id: "reviewer" } })
})
it("requires scoped administrative review and MFA before preparing limited access", async () => {
	const input = { providerId: "provider", email: "signer@example.test", confirmed: true }
	expect((await create(request(input))).status).toBe(200)
	expect(mocks.admin).toHaveBeenCalledWith(expect.any(Request), "provider.verification.review", {
		type: "provider",
		id: "provider",
	})
	expect(mocks.mfa).toHaveBeenCalledOnce()
	expect(mocks.create).toHaveBeenCalledWith(input, "reviewer")
})
it("uses the authenticated account for confirmation and never accepts a contract", async () => {
	const token = "synthetic".repeat(8)
	expect((await confirm(request({ token, consent: true }))).status).toBe(200)
	expect(mocks.confirm).toHaveBeenCalledWith(token, { id: "signer", email: "signer@example.test" })
	expect(mocks.mfa).not.toHaveBeenCalled()
	expect((await confirm(request({ token, consent: true, userId: "other" }))).status).toBe(422)
})
it("blocks missing consent, foreign origins and unauthenticated sessions", async () => {
	const token = "synthetic".repeat(8)
	expect((await confirm(request({ token, consent: false }))).status).toBe(422)
	expect(
		(await confirm(request({ token, consent: true }, "POST", "https://foreign.test"))).status
	).toBe(403)
	mocks.user.mockRejectedValueOnce(new Response(null, { status: 401 }))
	expect((await confirm(request({ token, consent: true }))).status).toBe(401)
	expect(mocks.confirm).not.toHaveBeenCalled()
})
it("requires explicit confirmation and MFA to revoke the exact link", async () => {
	const input = { providerId: "provider", linkId: "link", confirmed: true }
	expect((await revoke(request(input, "DELETE"))).status).toBe(200)
	expect(mocks.revoke).toHaveBeenCalledWith("provider", "link", "reviewer")
	expect(mocks.mfa).toHaveBeenCalledOnce()
	expect((await revoke(request({ ...input, confirmed: false }, "DELETE"))).status).toBe(422)
})
