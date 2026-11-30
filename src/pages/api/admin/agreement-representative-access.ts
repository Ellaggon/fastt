import type { APIRoute } from "astro"
import { ZodError, z } from "zod"
import { requireInternalPermission } from "@/lib/auth/internal-authorization"
import { requireRecentInternalAuthentication } from "@/lib/auth/internal-step-up"
import {
	AgreementTemplateError,
	createRepresentativeAccess,
	representativeAccessSchema,
	revokeRepresentativeAccess,
} from "@/modules/financial/commercial-agreements"

const command: APIRoute = async ({ request }) => {
	try {
		if (
			request.headers.get("sec-fetch-site") === "cross-site" ||
			(request.headers.get("origin") &&
				request.headers.get("origin") !== new URL(request.url).origin)
		)
			return Response.json({ error: "invalid_origin" }, { status: 403 })
		const raw = await request.json()
		const input =
			request.method === "DELETE"
				? z
						.strictObject({
							providerId: z.string().min(1),
							linkId: z.string().min(1),
							confirmed: z.literal(true),
						})
						.parse(raw)
				: representativeAccessSchema.parse(raw)
		const principal = await requireInternalPermission(request, "provider.verification.review", {
			type: "provider",
			id: input.providerId,
		})
		await requireRecentInternalAuthentication({ request, user: principal.user })
		if ("linkId" in input)
			await revokeRepresentativeAccess(input.providerId, input.linkId, principal.user.id)
		else await createRepresentativeAccess(input, principal.user.id)
		return Response.json(
			{
				ok: true,
				redirectTo: `/admin/commercial-agreement-signers?providerId=${encodeURIComponent(input.providerId)}&notice=${"linkId" in input ? "access_revoked" : "access_requested"}`,
			},
			{ headers: { "Cache-Control": "no-store" } }
		)
	} catch (error) {
		if (error instanceof Response) return error
		if (error instanceof AgreementTemplateError)
			return Response.json({ error: error.code }, { status: error.status })
		if (error instanceof ZodError || error instanceof SyntaxError)
			return Response.json({ error: "invalid_representative_access" }, { status: 422 })
		return Response.json({ error: "save_failed" }, { status: 500 })
	}
}
export const POST = command
export const DELETE = command
