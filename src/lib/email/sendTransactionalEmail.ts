import { logger } from "@/lib/observability/logger"
import { z } from "zod"

export type TransactionalEmailPayload = {
	to: string
	subject: string
	text: string
	html?: string
	tags?: Record<string, string>
}

export type TransactionalEmailResult = {
	ok: boolean
	provider: "log" | "resend" | "brevo"
	id?: string
	error?: string
}

function resolveFromAddress(): string | null {
	const configured = String(process.env.EMAIL_FROM ?? "").trim()
	if (!configured) return null
	return configured
}

function resolveReplyToAddress(): string {
	return String(process.env.EMAIL_REPLY_TO ?? "").trim()
}

function isUnusableFromAddress(from: string): boolean {
	const lower = from.toLowerCase()
	return lower.includes("@fastt.local") || lower.endsWith(".local>") || lower.endsWith(".local")
}

function resolveProvider(): TransactionalEmailResult["provider"] {
	const raw = String(process.env.EMAIL_PROVIDER ?? "log")
		.trim()
		.toLowerCase()
	if (raw === "resend") return "resend"
	if (raw === "brevo") return "brevo"
	return "log"
}

const brevoConfigurationSchema = z.object({
	apiKey: z.string().min(1),
	email: z.email(),
	name: z.string().min(1).max(128),
	replyTo: z.union([z.literal(""), z.email()]),
})

function brevoConfiguration() {
	return brevoConfigurationSchema.safeParse({
		apiKey: String(process.env.BREVO_API_KEY ?? "").trim(),
		email: String(process.env.BREVO_SENDER_EMAIL ?? "").trim(),
		name: String(process.env.BREVO_SENDER_NAME ?? "Fastt").trim(),
		replyTo: resolveReplyToAddress(),
	})
}

async function sendViaBrevo(payload: TransactionalEmailPayload): Promise<TransactionalEmailResult> {
	const configuration = brevoConfiguration()
	if (!configuration.success || !z.email().safeParse(payload.to).success) {
		return { ok: false, provider: "brevo", error: "invalid_brevo_configuration_or_recipient" }
	}
	const { apiKey, email, name, replyTo } = configuration.data
	const response = await fetch("https://api.brevo.com/v3/smtp/email", {
		method: "POST",
		redirect: "error",
		signal: AbortSignal.timeout(15_000),
		headers: { "api-key": apiKey, "Content-Type": "application/json" },
		body: JSON.stringify({
			sender: { email, name },
			to: [{ email: payload.to }],
			subject: payload.subject,
			textContent: payload.text,
			htmlContent: payload.html,
			replyTo: replyTo ? { email: replyTo } : undefined,
			tags: payload.tags
				? Object.entries(payload.tags).map(([key, value]) => `${key}:${value}`)
				: undefined,
		}),
	})
	if (!response.ok) {
		return { ok: false, provider: "brevo", error: `brevo_http_${response.status}` }
	}
	const body = await response.json().catch(() => null)
	const parsed = z.object({ messageId: z.string().trim().min(1) }).safeParse(body)
	if (!parsed.success) {
		return { ok: false, provider: "brevo", error: "brevo_response_invalid" }
	}
	return { ok: true, provider: "brevo", id: parsed.data.messageId }
}

async function sendViaResend(
	payload: TransactionalEmailPayload
): Promise<TransactionalEmailResult> {
	const apiKey = String(process.env.RESEND_API_KEY ?? "").trim()
	if (!apiKey) {
		return { ok: false, provider: "resend", error: "missing_resend_api_key" }
	}

	const from = resolveFromAddress()
	if (!from) {
		return { ok: false, provider: "resend", error: "missing_email_from" }
	}
	if (isUnusableFromAddress(from)) {
		return { ok: false, provider: "resend", error: "invalid_email_from_local_domain" }
	}
	const replyTo = resolveReplyToAddress()
	if (replyTo && !z.email().safeParse(replyTo).success) {
		return { ok: false, provider: "resend", error: "invalid_email_reply_to" }
	}

	const response = await fetch("https://api.resend.com/emails", {
		method: "POST",
		headers: {
			"Authorization": `Bearer ${apiKey}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			from,
			reply_to: replyTo || undefined,
			to: [payload.to],
			subject: payload.subject,
			text: payload.text,
			html: payload.html ?? undefined,
			tags: payload.tags
				? Object.entries(payload.tags).map(([name, value]) => ({ name, value }))
				: undefined,
		}),
	})

	const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string }
	if (!response.ok) {
		return {
			ok: false,
			provider: "resend",
			error: String(body.message || `resend_http_${response.status}`),
		}
	}
	return { ok: true, provider: "resend", id: body.id }
}

/**
 * Thin transactional email sender.
 * Default sink: structured log (local/dev). Real delivery uses Resend or Brevo.
 * Provider acceptance does not certify delivery to the recipient's mailbox.
 */
export async function sendTransactionalEmail(
	payload: TransactionalEmailPayload
): Promise<TransactionalEmailResult> {
	const to = String(payload.to ?? "")
		.trim()
		.toLowerCase()
	const subject = String(payload.subject ?? "").trim()
	const text = String(payload.text ?? "").trim()
	if (!to || !subject || !text) {
		return { ok: false, provider: "log", error: "invalid_email_payload" }
	}

	const provider = resolveProvider()
	const deliveryMode = String(process.env.EMAIL_DELIVERY_MODE ?? "").trim()
	if (provider !== "log" && deliveryMode) {
		const allowed = String(process.env.EMAIL_ALLOWED_TO ?? "")
			.trim()
			.toLowerCase()
		if (deliveryMode !== "restricted" || !z.email().safeParse(allowed).success || to !== allowed)
			return { ok: false, provider, error: "email_recipient_not_allowed" }
	}
	if (process.env.VERCEL_ENV === "preview" && provider !== "log") {
		const allowed = String(process.env.PREVIEW_EMAIL_ALLOWED_TO ?? "")
			.trim()
			.toLowerCase()
		if (provider !== "brevo" || !z.email().safeParse(allowed).success || to !== allowed) {
			return { ok: false, provider, error: "preview_email_recipient_not_allowed" }
		}
	}
	if (provider === "resend" || provider === "brevo") {
		const sender = provider === "brevo" ? sendViaBrevo : sendViaResend
		const result = await sender({ ...payload, to, subject, text }).catch((error) => ({
			ok: false as const,
			provider,
			error:
				provider === "brevo"
					? "brevo_transport_failed"
					: error instanceof Error
						? error.message
						: String(error),
		}))
		if (!result.ok) {
			logger.warn("email.send.failed", {
				provider: result.provider,
				to,
				subject,
				error: result.error,
				tags: payload.tags ?? null,
			})
		} else {
			logger.info("email.send.ok", {
				provider: result.provider,
				to,
				subject,
				id: result.id ?? null,
				tags: payload.tags ?? null,
			})
		}
		return result
	}

	logger.info("email.send", {
		provider: "log",
		to,
		subject,
		textPreview: text.slice(0, 280),
		tags: payload.tags ?? null,
	})
	return { ok: true, provider: "log" }
}

/** True when Resend is selected and required env looks present (does not call the API). */
export function isResendEmailConfigured(): boolean {
	if (resolveProvider() !== "resend") return false
	const apiKey = String(process.env.RESEND_API_KEY ?? "").trim()
	const from = resolveFromAddress()
	const replyTo = resolveReplyToAddress()
	return Boolean(
		apiKey &&
		from &&
		!isUnusableFromAddress(from) &&
		(!replyTo || z.email().safeParse(replyTo).success)
	)
}

/** Configuration presence only; never claims sender verification or actual delivery. */
export function isTransactionalEmailConfigured(): boolean {
	return resolveProvider() === "brevo" ? brevoConfiguration().success : isResendEmailConfigured()
}

/** Prefer PUBLIC_APP_URL, else request origin. */
export function resolvePublicAppOrigin(requestUrl: string | URL): string {
	const configured = String(process.env.PUBLIC_APP_URL ?? process.env.SITE_URL ?? "")
		.trim()
		.replace(/\/$/, "")
	if (configured.startsWith("http://") || configured.startsWith("https://")) {
		return configured
	}
	return new URL(requestUrl).origin
}
