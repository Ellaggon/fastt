import type { APIRoute } from "astro"
import { timingSafeEqual } from "node:crypto"
import { sendTransactionalEmail } from "@/lib/email/sendTransactionalEmail"

export const prerender = false

const json = (body: unknown, status: number) =>
	Response.json(body, { status, headers: { "Cache-Control": "no-store" } })

export const POST: APIRoute = async ({ request }) => {
	const token = String(process.env.BETA_EMAIL_PROBE_TOKEN ?? "")
	const expires = Date.parse(process.env.BETA_EMAIL_PROBE_EXPIRES_AT ?? "")
	const remaining = expires - Date.now()
	if (
		process.env.VERCEL_ENV !== "production" ||
		process.env.EMAIL_DELIVERY_MODE !== "restricted" ||
		token.length < 32 ||
		!Number.isFinite(remaining) ||
		remaining <= 0 ||
		remaining > 24 * 60 * 60 * 1000
	)
		return json({ error: "not_found" }, 404)
	const authorization = Buffer.from(request.headers.get("authorization") ?? "")
	const expected = Buffer.from(`Bearer ${token}`)
	if (authorization.length !== expected.length || !timingSafeEqual(authorization, expected))
		return json({ error: "unauthorized" }, 401)
	const origin = request.headers.get("origin")
	if (
		request.headers.get("sec-fetch-site") === "cross-site" ||
		(origin && origin !== new URL(request.url).origin)
	)
		return json({ error: "invalid_origin" }, 403)
	if (process.env.EMAIL_PROVIDER !== "brevo")
		return json({ error: "probe_provider_not_configured" }, 503)
	// Recipient and content are server-owned: this is not a general-purpose mail relay.
	const mail = await sendTransactionalEmail({
		to: String(process.env.EMAIL_ALLOWED_TO ?? ""),
		subject: "Fastt: prueba de correo desde la beta principal",
		text: "Este correo fue enviado por la beta tecnica Fastt alojada en el entorno principal de Vercel mediante Brevo. No crea invitaciones, solicitudes de recuperacion, contratos ni cobros. No requiere responder ni compartir claves.",
		tags: { kind: "beta_runtime_probe" },
	})
	return json(
		{
			ok: mail.ok,
			provider: mail.provider,
			messageId: mail.id ?? null,
			error: mail.error ?? null,
			deployment: process.env.VERCEL_DEPLOYMENT_ID ?? null,
			deliveryConfirmed: false,
		},
		mail.ok ? 200 : 502
	)
}
