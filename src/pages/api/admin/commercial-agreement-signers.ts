import type { APIRoute } from "astro"
import { ZodError } from "zod"
import { requireInternalPermission } from "@/lib/auth/internal-authorization"
import { requireRecentInternalAuthentication } from "@/lib/auth/internal-step-up"
import {
	AgreementTemplateError,
	recordSigningAuthorization,
	revokeSigningAuthorization,
	revokeSigningAuthorizationInputSchema,
	signingAuthorizationInputSchema,
} from "@/modules/financial/commercial-agreements"

async function command(request: Request, revoke: boolean) {
	try {
		if (
			request.headers.get("sec-fetch-site") === "cross-site" ||
			(request.headers.get("origin") &&
				request.headers.get("origin") !== new URL(request.url).origin)
		)
			return Response.json({ error: "invalid_origin" }, { status: 403 })
		const raw = await request.json()
		const input = revoke
			? revokeSigningAuthorizationInputSchema.parse(raw)
			: signingAuthorizationInputSchema.parse(raw)
		const principal = await requireInternalPermission(request, "provider.verification.review", {
			type: "provider",
			id: input.providerId,
		})
		await requireRecentInternalAuthentication({ request, user: principal.user })
		const saved = revoke
			? await revokeSigningAuthorization(input, principal.user.id)
			: await recordSigningAuthorization(input, principal.user.id)
		return Response.json(
			{ ok: true, authorizationId: saved.id },
			{ headers: { "Cache-Control": "no-store" } }
		)
	} catch (error) {
		if (error instanceof Response) return error
		if (error instanceof AgreementTemplateError)
			return Response.json({ error: error.code }, { status: error.status })
		if (error instanceof ZodError || error instanceof SyntaxError)
			return Response.json({ error: "invalid_signer_authorization" }, { status: 422 })
		console.error("commercial_agreement.signer_review_failed")
		return Response.json({ error: "save_failed" }, { status: 500 })
	}
}

export const POST: APIRoute = ({ request }) => command(request, false)
export const DELETE: APIRoute = ({ request }) => command(request, true)
