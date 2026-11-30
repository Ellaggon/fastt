import type { APIRoute } from "astro"
import { requireAuth } from "@/lib/auth/requireAuth"
import { requestMfaRecovery, listOwnMfaRecoveryRequests } from "@/lib/auth/mfaRecovery"
import {
	ProviderSupportError,
	parseSupportBody,
	parseSupportKey,
	replyToProviderSupport,
} from "@/lib/provider-support"
import { notifyProviderSupportTeam } from "@/lib/email/providerSupportAlertEmail"
import { sendTransactionalEmail } from "@/lib/email/sendTransactionalEmail"
import { sanitizeReturnTo } from "@/lib/auth/returnTo"

export const POST: APIRoute = async ({ request }) => {
	if (
		request.headers.get("sec-fetch-site") === "cross-site" ||
		(request.headers.get("origin") && request.headers.get("origin") !== new URL(request.url).origin)
	)
		return Response.json({ error: "invalid_origin" }, { status: 403 })
	const user = await requireAuth(request).catch((error: unknown) => error)
	if (user instanceof Response) return user
	if (!user || typeof user !== "object" || !("id" in user) || !("email" in user))
		return Response.json({ error: "unauthorized" }, { status: 401 })
	let returnTo = "/dashboard"
	let result = "failed"
	try {
		const form = await request.formData()
		returnTo = sanitizeReturnTo(form.get("returnTo"), "/dashboard")
		const replyId = String(form.get("replyTo") ?? "")
		if (replyId) {
			const own = await listOwnMfaRecoveryRequests(String(user.id))
			const thread = own.find(({ request }) => request.id === replyId)
			if (!thread || thread.request.status === "resolved")
				throw new ProviderSupportError("forbidden", 403)
			const inserted = await replyToProviderSupport({
				requestId: replyId,
				actorUserId: String(user.id),
				authorRole: "provider",
				body: parseSupportBody(form.get("body")),
				requestKey: parseSupportKey(form.get("requestKey")),
				status: "open",
			})
			if (inserted)
				await notifyProviderSupportTeam({
					event: "provider_reply",
					requestId: replyId,
					topic: "other",
					line: "account",
					requestUrl: request.url,
				}).catch(() => undefined)
			const destination = new URL("/auth/mfa/recovery", request.url)
			destination.searchParams.set("returnTo", returnTo)
			destination.searchParams.set("result", "received")
			return Response.redirect(destination, 303)
		}
		const saved = await requestMfaRecovery({
			user: user as { id: string; email: string },
			providerId: String(form.get("providerId") ?? ""),
			requestKey: String(form.get("requestKey") ?? ""),
			confirmed: form.get("confirmed") === "on",
		})
		result = "received"
		if (saved.created) {
			// Notification failure must not discard a saved recovery request.
			await notifyProviderSupportTeam({
				event: "new_request",
				requestId: saved.id,
				topic: "other",
				line: "account",
				requestUrl: request.url,
			}).catch(() => undefined)
			const mail = await sendTransactionalEmail({
				to: String(user.email),
				subject: "Fastt: solicitud de recuperación de autenticador recibida",
				text: "Recibimos una solicitud de recuperación del autenticador de tu cuenta Fastt. No hemos eliminado tu autenticador ni aprobado acceso o contratos. Soporte debe verificar tu identidad antes de cualquier cambio. Si no solicitaste esta recuperación, informa a Soporte desde Fastt. Nunca compartas códigos de autenticación ni contraseñas.",
			}).catch(() => null)
			result =
				mail?.ok && mail.provider === "resend"
					? "received_email_sent"
					: "received_email_unconfirmed"
		}
	} catch (error) {
		result = error instanceof ProviderSupportError ? error.code : "unavailable"
	}
	const destination = new URL("/auth/mfa/recovery", request.url)
	destination.searchParams.set("returnTo", returnTo)
	destination.searchParams.set("result", result)
	return Response.redirect(destination, 303)
}
