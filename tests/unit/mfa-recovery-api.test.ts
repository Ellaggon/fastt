import { beforeEach, expect, it, vi } from "vitest"
import type { APIContext } from "astro"
const mocks = vi.hoisted(() => ({
	auth: vi.fn(),
	request: vi.fn(),
	own: vi.fn(),
	reply: vi.fn(),
	mail: vi.fn(),
	alert: vi.fn(),
}))
vi.mock("@/lib/auth/requireAuth", () => ({ requireAuth: mocks.auth }))
vi.mock("@/lib/auth/mfaRecovery", () => ({
	requestMfaRecovery: mocks.request,
	listOwnMfaRecoveryRequests: mocks.own,
}))
vi.mock("@/lib/provider-support", async (original) => ({
	...(await original<Record<string, unknown>>()),
	replyToProviderSupport: mocks.reply,
}))
vi.mock("@/lib/email/sendTransactionalEmail", () => ({ sendTransactionalEmail: mocks.mail }))
vi.mock("@/lib/email/providerSupportAlertEmail", () => ({ notifyProviderSupportTeam: mocks.alert }))
import { POST } from "@/pages/api/auth/mfa/recovery"
function request(values: Record<string, string> = {}, origin = "http://localhost") {
	return {
		request: new Request("http://localhost/api/auth/mfa/recovery", {
			method: "POST",
			headers: { origin },
			body: new URLSearchParams({
				providerId: "provider",
				requestKey: "synthetic-key",
				confirmed: "on",
				returnTo: "/agreements",
				...values,
			}),
		}),
	} as APIContext
}
beforeEach(() => {
	vi.resetAllMocks()
	mocks.auth.mockResolvedValue({ id: "account", email: "owner@example.test" })
	mocks.request.mockResolvedValue({ id: "request", created: true })
	mocks.mail.mockResolvedValue({ ok: true, provider: "resend" })
	mocks.alert.mockResolvedValue(undefined)
})
it("creates intake for the session account without requiring the lost MFA", async () => {
	const response = await POST(request({ email: "other@example.test", userId: "other" }))
	expect(response.status).toBe(303)
	expect(mocks.request).toHaveBeenCalledWith(
		expect.objectContaining({
			user: { id: "account", email: "owner@example.test" },
			providerId: "provider",
			confirmed: true,
		})
	)
	expect(mocks.mail).toHaveBeenCalledWith(expect.objectContaining({ to: "owner@example.test" }))
	expect(response.headers.get("location")).toContain("received_email_sent")
})
it("does not report logged mail as delivered", async () => {
	mocks.mail.mockResolvedValue({ ok: true, provider: "log" })
	expect((await POST(request())).headers.get("location")).toContain("received_email_unconfirmed")
})
it("keeps the saved request if notifications fail", async () => {
	mocks.mail.mockRejectedValue(new Error("mail unavailable"))
	mocks.alert.mockRejectedValue(new Error("alert unavailable"))
	expect((await POST(request())).headers.get("location")).toContain("received_email_unconfirmed")
})
it("does not repeatedly send mail when reusing an open request", async () => {
	mocks.request.mockResolvedValue({ id: "request", created: false })
	await POST(request())
	expect(mocks.mail).not.toHaveBeenCalled()
	expect(mocks.alert).not.toHaveBeenCalled()
})
it("blocks foreign origins and unauthenticated intake", async () => {
	expect((await POST(request({}, "https://foreign.test"))).status).toBe(403)
	expect(mocks.auth).not.toHaveBeenCalled()
	mocks.auth.mockRejectedValue(new Response(null, { status: 401 }))
	expect((await POST(request())).status).toBe(401)
	expect(mocks.request).not.toHaveBeenCalled()
})
it("sanitizes the return destination and does not claim an authenticator reset", async () => {
	const response = await POST(request({ returnTo: "https://foreign.test" }))
	expect(response.headers.get("location")).not.toContain("foreign.test")
	expect(response.headers.get("location")).not.toContain("completed")
})
it("does not let the account reply to another person's recovery request", async () => {
	mocks.own.mockResolvedValue([])
	const response = await POST(
		request({ replyTo: "foreign-request", body: "A synthetic response only" })
	)
	expect(response.headers.get("location")).toContain("forbidden")
	expect(mocks.reply).not.toHaveBeenCalled()
})
