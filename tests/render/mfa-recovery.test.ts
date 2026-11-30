import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ providers: vi.fn(), requests: vi.fn() }))
vi.mock("@/lib/auth/getUserFromRequest", () => ({
	getUserFromRequest: async () => ({ id: "account", email: "owner@example.test" }),
}))
vi.mock("@/lib/auth/mfaRecovery", () => ({
	listMfaRecoveryProviders: mocks.providers,
	listOwnMfaRecoveryRequests: mocks.requests,
}))
import Mfa from "@/pages/auth/mfa.astro"
import Recovery from "@/pages/auth/mfa/recovery.astro"
beforeEach(() => {
	mocks.providers.mockResolvedValue([{ id: "provider", name: "Synthetic business" }])
	mocks.requests.mockResolvedValue([])
})
it("links the challenge to recovery while preserving its destination", async () => {
	const container = await AstroContainer.create()
	const html = await container.renderToString(Mfa, {
		request: new Request("http://localhost/auth/mfa?returnTo=%2Fagreements"),
	})
	expect(html).toContain("Perdí mi autenticador")
	expect(html).toContain("/auth/mfa/recovery?returnTo=%2Fagreements")
})
it("offers recovery intake, not one-click unenrollment", async () => {
	const container = await AstroContainer.create()
	const html = await container.renderToString(Recovery, {
		request: new Request("http://localhost/auth/mfa/recovery"),
	})
	expect(html).toContain("Solicitar recuperación")
	expect(html).toMatch(/ni se\s+desactiva MFA/)
	expect(html).not.toContain("supabase.com/dashboard")
	expect(html).not.toContain("deleteFactor")
	expect(html).not.toMatch(/<input[^>]*checked/)
})
it("reports a pending request and undelivered mail without claiming recovery", async () => {
	mocks.requests.mockResolvedValue([
		{ request: { status: "open", createdAt: new Date("2026-11-30") } },
	])
	const container = await AstroContainer.create()
	const html = await container.renderToString(Recovery, {
		request: new Request("http://localhost/auth/mfa/recovery?result=received_email_unconfirmed"),
	})
	expect(html).toContain("Solicitud recibida")
	expect(html).toContain("Correo sin confirmar")
	expect(html).toContain("Aún no se ha restablecido")
})
