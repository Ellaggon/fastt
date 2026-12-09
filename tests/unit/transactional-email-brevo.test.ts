import { afterEach, expect, test, vi } from "vitest"
import {
	isResendEmailConfigured,
	isTransactionalEmailConfigured,
	sendTransactionalEmail,
} from "@/lib/email/sendTransactionalEmail"
import { classifyInvitationMailStatus } from "@/lib/email/invitationMailStatus"
import { providerSupportAlertReadiness } from "@/lib/email/providerSupportAlertEmail"

afterEach(() => {
	vi.unstubAllEnvs()
	vi.unstubAllGlobals()
})

function configure() {
	vi.stubEnv("VERCEL_ENV", "")
	vi.stubEnv("EMAIL_DELIVERY_MODE", "")
	vi.stubEnv("EMAIL_PROVIDER", "brevo")
	vi.stubEnv("BREVO_API_KEY", "synthetic-key")
	vi.stubEnv("BREVO_SENDER_EMAIL", "sender@example.com")
	vi.stubEnv("BREVO_SENDER_NAME", "Fastt")
	vi.stubEnv("EMAIL_REPLY_TO", "support@proton.me")
	vi.stubEnv("PROVIDER_SUPPORT_ALERT_TO", "support@example.com")
	const fetcher = vi
		.fn()
		.mockResolvedValue(Response.json({ messageId: "synthetic-message" }, { status: 201 }))
	vi.stubGlobal("fetch", fetcher)
	return fetcher
}

const message = {
	to: "recipient@example.com",
	subject: "Synthetic test",
	text: "No live delivery",
	html: "<p>No live delivery</p>",
	tags: { kind: "invitation" },
}

test("Brevo uses its own credential and payload, without contacting Resend", async () => {
	const fetcher = configure()
	expect(isTransactionalEmailConfigured()).toBe(true)
	expect(isResendEmailConfigured()).toBe(false)
	expect(providerSupportAlertReadiness().configured).toBe(true)
	const result = await sendTransactionalEmail(message)
	expect(result).toEqual({ ok: true, provider: "brevo", id: "synthetic-message" })
	expect(classifyInvitationMailStatus(result)).toBe("sent")
	expect(fetcher).toHaveBeenCalledTimes(1)
	const [url, request] = fetcher.mock.calls[0]
	expect(url).toBe("https://api.brevo.com/v3/smtp/email")
	expect(request.headers["api-key"]).toBe("synthetic-key")
	expect(request.redirect).toBe("error")
	expect(request.signal).toBeInstanceOf(AbortSignal)
	expect(JSON.parse(request.body)).toEqual({
		sender: { email: "sender@example.com", name: "Fastt" },
		to: [{ email: message.to }],
		subject: message.subject,
		textContent: message.text,
		htmlContent: message.html,
		replyTo: { email: "support@proton.me" },
		tags: ["kind:invitation"],
	})
})

test.each(["BREVO_API_KEY", "BREVO_SENDER_EMAIL", "BREVO_SENDER_NAME"])(
	"missing %s fails before network access",
	async (key) => {
		const fetcher = configure()
		vi.stubEnv(key, "")
		expect(isTransactionalEmailConfigured()).toBe(false)
		expect((await sendTransactionalEmail(message)).ok).toBe(false)
		expect(fetcher).not.toHaveBeenCalled()
	}
)

test("invalid reply address and recipient are rejected without sending", async () => {
	const fetcher = configure()
	vi.stubEnv("EMAIL_REPLY_TO", "invalid\r\nBcc: recipient@example.com")
	expect((await sendTransactionalEmail(message)).ok).toBe(false)
	vi.stubEnv("EMAIL_REPLY_TO", "")
	expect((await sendTransactionalEmail({ ...message, to: "invalid" })).ok).toBe(false)
	expect(fetcher).not.toHaveBeenCalled()
})

test.each([401, 429, 503])(
	"HTTP %s is a failure, with no automatic duplicate or provider fallback",
	async (status) => {
		const fetcher = configure()
		fetcher.mockResolvedValue(new Response("private provider detail", { status }))
		expect(await sendTransactionalEmail(message)).toEqual({
			ok: false,
			provider: "brevo",
			error: `brevo_http_${status}`,
		})
		expect(fetcher).toHaveBeenCalledTimes(1)
	}
)

test("successful HTTP without a message reference does not count as accepted", async () => {
	const fetcher = configure()
	fetcher.mockResolvedValue(Response.json({}))
	expect(await sendTransactionalEmail(message)).toEqual({
		ok: false,
		provider: "brevo",
		error: "brevo_response_invalid",
	})
})

test("transport exceptions are sanitized and do not fall back to log success", async () => {
	const fetcher = configure()
	fetcher.mockRejectedValue(new Error("sensitive transport detail"))
	expect(await sendTransactionalEmail(message)).toEqual({
		ok: false,
		provider: "brevo",
		error: "brevo_transport_failed",
	})
	expect(fetcher).toHaveBeenCalledTimes(1)
})

test("Preview permits only its explicitly configured test recipient", async () => {
	const fetcher = configure()
	vi.stubEnv("VERCEL_ENV", "preview")
	vi.stubEnv("PREVIEW_EMAIL_ALLOWED_TO", "recipient@example.com")
	expect((await sendTransactionalEmail(message)).ok).toBe(true)
	fetcher.mockClear()
	expect(await sendTransactionalEmail({ ...message, to: "another@example.com" })).toEqual({
		ok: false,
		provider: "brevo",
		error: "preview_email_recipient_not_allowed",
	})
	vi.stubEnv("PREVIEW_EMAIL_ALLOWED_TO", "")
	expect((await sendTransactionalEmail(message)).ok).toBe(false)
	expect(fetcher).not.toHaveBeenCalled()
})

test("restricted beta delivery fails closed for other recipients or invalid policy", async () => {
	const fetcher = configure()
	vi.stubEnv("VERCEL_ENV", "production")
	vi.stubEnv("EMAIL_DELIVERY_MODE", "restricted")
	vi.stubEnv("EMAIL_ALLOWED_TO", message.to)
	expect((await sendTransactionalEmail(message)).ok).toBe(true)
	fetcher.mockClear()
	for (const allowed of ["", "invalid", "another@example.com", `${message.to},other@example.com`]) {
		vi.stubEnv("EMAIL_ALLOWED_TO", allowed)
		expect((await sendTransactionalEmail(message)).error).toBe("email_recipient_not_allowed")
	}
	vi.stubEnv("EMAIL_ALLOWED_TO", message.to)
	vi.stubEnv("EMAIL_DELIVERY_MODE", "unknown")
	expect((await sendTransactionalEmail(message)).error).toBe("email_recipient_not_allowed")
	expect(fetcher).not.toHaveBeenCalled()
})
