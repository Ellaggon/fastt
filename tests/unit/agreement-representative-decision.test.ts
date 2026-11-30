import { beforeEach, expect, it, vi } from "vitest"
import type { APIContext } from "astro"

const mocks = vi.hoisted(() => ({
	user: vi.fn(), access: vi.fn(), prepare: vi.fn(), present: vi.fn(), accept: vi.fn(), mfa: vi.fn(), row: vi.fn(),
}))
vi.mock("@/lib/auth/requireAuth", () => ({ requireAuth: mocks.user }))
vi.mock("@/lib/auth/internal-step-up", () => ({ requireRecentSessionAuthentication: mocks.mfa }))
vi.mock("@/shared/infrastructure/db/compat", async (original) => ({
	...(await original<Record<string, unknown>>()),
	db: { transaction: (callback: (tx: unknown) => unknown) => callback({
		select: () => ({ from: () => ({ where: mocks.row }) }),
	}) },
}))
vi.mock("@/modules/financial/infrastructure/repositories/AgreementRepresentativeAccessRepository", () => ({ hasRepresentativeAccess: mocks.access }))
vi.mock("@/modules/financial/commercial-agreements", async (original) => ({
	...(await original<Record<string, unknown>>()),
	prepareStandardCommercialAgreement: mocks.prepare,
	presentStandardCommercialAgreement: mocks.present,
	acceptCommercialAgreement: mocks.accept,
}))
import { POST } from "@/pages/api/agreements/decision"
const input = { action: "generate", providerId: "provider", authorizationId: "authority" }
const request = (body: unknown, origin = "http://localhost") => ({ request: new Request("http://localhost/api/agreements/decision", {
	method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
}) }) as APIContext
beforeEach(() => {
	vi.resetAllMocks()
	mocks.user.mockResolvedValue({ id: "signer" })
	mocks.access.mockResolvedValue(true)
})
it("derives the signer from the session and only prepares a proposal", async () => {
	expect((await POST(request(input))).status).toBe(200)
	expect(mocks.access).toHaveBeenCalledWith(expect.any(Object), "provider", "signer")
	expect(mocks.prepare).toHaveBeenCalledWith({ providerId: "provider", authorizationId: "authority", actorUserId: "signer", signerUserId: "signer" })
	expect(mocks.accept).not.toHaveBeenCalled()
	expect(mocks.present).not.toHaveBeenCalled()
	expect(mocks.mfa).not.toHaveBeenCalled()
})
it("accepts only the session signer's standard proposal, with consent and no provider MFA", async () => {
	mocks.row.mockResolvedValue([{ id: "agreement", providerId: "provider", termsJson: { standardSource: {} } }])
	const body = { action: "accept", agreementId: "agreement", termsHash: "a".repeat(64), consent: true }
	expect((await POST(request(body))).status).toBe(200)
	expect(mocks.accept).toHaveBeenCalledWith(expect.objectContaining({ userId: "signer", providerId: "provider", providerSessionAuthenticated: true, requireReviewedSigningAuthority: true }))
	expect(mocks.mfa).not.toHaveBeenCalled()
	expect((await POST(request({ ...body, consent: false }))).status).toBe(422)
	expect((await POST(request({ ...body, providerSessionAuthenticated: true }))).status).toBe(422)
	mocks.access.mockResolvedValue(false)
	expect((await POST(request(body))).status).toBe(403)
})
it("rejects unconfirmed access and attempts to nominate another signer", async () => {
	mocks.access.mockResolvedValue(false)
	expect((await POST(request(input))).status).toBe(403)
	expect((await POST(request({ ...input, signerUserId: "other" }))).status).toBe(422)
	expect(mocks.prepare).not.toHaveBeenCalled()
})
it("rejects foreign origins and expired sessions before preparation", async () => {
	expect((await POST(request(input, "https://foreign.test"))).status).toBe(403)
	mocks.user.mockRejectedValue(new Response(null, { status: 401 }))
	expect((await POST(request(input))).status).toBe(401)
	expect(mocks.prepare).not.toHaveBeenCalled()
})
