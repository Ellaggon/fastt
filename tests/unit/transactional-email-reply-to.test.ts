import { afterEach, expect, test, vi } from "vitest"
import { isResendEmailConfigured, sendTransactionalEmail } from "@/lib/email/sendTransactionalEmail"

afterEach(() => {
	vi.unstubAllEnvs()
	vi.unstubAllGlobals()
})

function configure(replyTo: string) {
	vi.stubEnv("EMAIL_PROVIDER", "resend")
	vi.stubEnv("RESEND_API_KEY", "re_synthetic")
	vi.stubEnv("EMAIL_FROM", "Fastt <notifications@example.com>")
	vi.stubEnv("EMAIL_REPLY_TO", replyTo)
	const fetcher = vi.fn().mockResolvedValue(Response.json({ id: "synthetic-email" }))
	vi.stubGlobal("fetch", fetcher)
	return fetcher
}

const message = { to: "recipient@example.com", subject: "Synthetic check", text: "Test only" }

test("uses an independent reply inbox without changing the sender", async () => {
	const fetcher = configure("  support@proton.me  ")
	expect(isResendEmailConfigured()).toBe(true)
	expect((await sendTransactionalEmail(message)).ok).toBe(true)
	const body = JSON.parse(fetcher.mock.calls[0][1].body)
	expect(body.from).toBe("Fastt <notifications@example.com>")
	expect(body.reply_to).toBe("support@proton.me")
})

test("preserves existing requests when reply inbox is unset", async () => {
	const fetcher = configure("")
	await sendTransactionalEmail(message)
	expect(JSON.parse(fetcher.mock.calls[0][1].body)).not.toHaveProperty("reply_to")
})

test.each(["not-an-email", "support@example.com\r\nBcc: other@example.com", "one@example.com,two@example.com"])(
	"rejects invalid reply configuration without sending: %s",
	async (replyTo) => {
		const fetcher = configure(replyTo)
		expect(isResendEmailConfigured()).toBe(false)
		expect(await sendTransactionalEmail(message)).toEqual({
			ok: false,
			provider: "resend",
			error: "invalid_email_reply_to",
		})
		expect(fetcher).not.toHaveBeenCalled()
	}
)
