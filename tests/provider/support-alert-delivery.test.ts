import { afterEach, expect, it, vi } from "vitest"
import { notifyProviderSupportTeam } from "@/lib/email/providerSupportAlertEmail"

afterEach(() => {
	vi.unstubAllEnvs()
	vi.unstubAllGlobals()
})

function setup() {
	vi.stubEnv("VERCEL_ENV", "")
	vi.stubEnv("EMAIL_PROVIDER", "brevo")
	vi.stubEnv("EMAIL_DELIVERY_MODE", "restricted")
	vi.stubEnv("EMAIL_ALLOWED_TO", "admin@example.com")
	vi.stubEnv("PROVIDER_SUPPORT_ALERT_TO", "admin@example.com")
	vi.stubEnv("BREVO_API_KEY", "synthetic-only")
	vi.stubEnv("BREVO_SENDER_EMAIL", "sender@example.com")
	vi.stubEnv("BREVO_SENDER_NAME", "Fastt")
	vi.stubEnv("EMAIL_REPLY_TO", "")
	vi.stubEnv("PUBLIC_APP_URL", "http://localhost:4321")
	const fetcher = vi
		.fn()
		.mockResolvedValue(Response.json({ messageId: "synthetic" }, { status: 201 }))
	vi.stubGlobal("fetch", fetcher)
	return fetcher
}

const event = {
	event: "new_request" as const,
	requestId: "synthetic-support",
	topic: "other" as const,
	line: "account" as const,
	requestUrl: "http://localhost:4321",
}

it.each(["new_request", "provider_reply"] as const)(
	"routes %s only to the allowed support recipient",
	async (kind) => {
		const fetcher = setup()
		expect((await notifyProviderSupportTeam({ ...event, event: kind }))?.ok).toBe(true)
		expect(fetcher).toHaveBeenCalledTimes(1)
		const payload = JSON.parse(fetcher.mock.calls[0][1].body)
		expect(payload.to).toEqual([{ email: "admin@example.com" }])
		expect(payload.textContent).toContain("/admin/support?")
		expect(payload.textContent).not.toContain("synthetic-only")
	}
)

it("does not contact the transport without a support recipient", async () => {
	const fetcher = setup()
	vi.stubEnv("PROVIDER_SUPPORT_ALERT_TO", "")
	expect(await notifyProviderSupportTeam(event)).toBeNull()
	expect(fetcher).not.toHaveBeenCalled()
})

it("blocks a recipient outside the restricted inbox before transport", async () => {
	const fetcher = setup()
	vi.stubEnv("PROVIDER_SUPPORT_ALERT_TO", "third-party@example.com")
	expect(await notifyProviderSupportTeam(event)).toMatchObject({
		ok: false,
		error: "email_recipient_not_allowed",
	})
	expect(fetcher).not.toHaveBeenCalled()
})

it("reports delivery failure without throwing or automatically duplicating the send", async () => {
	const fetcher = setup()
	fetcher.mockRejectedValue(new Error("synthetic network interruption"))
	expect(await notifyProviderSupportTeam(event)).toMatchObject({
		ok: false,
		error: "brevo_transport_failed",
	})
	expect(fetcher).toHaveBeenCalledTimes(1)
})
