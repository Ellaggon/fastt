import type { APIRoute } from "astro"
import { z } from "zod"
import { requireAuth } from "@/lib/auth/requireAuth"
import {
	AgreementTemplateError,
	confirmRepresentativeAccess,
} from "@/modules/financial/commercial-agreements"

export const POST: APIRoute = async ({ request }) => {
	try {
		if (
			request.headers.get("sec-fetch-site") === "cross-site" ||
			(request.headers.get("origin") &&
				request.headers.get("origin") !== new URL(request.url).origin)
		)
			return Response.json({ error: "invalid_origin" }, { status: 403 })
		const input = z
			.strictObject({ token: z.string().min(32).max(200), consent: z.literal(true) })
			.parse(await request.json())
		const user = await requireAuth(request)
		await confirmRepresentativeAccess(input.token, user)
		return Response.json(
			{ ok: true, redirectTo: "/agreements?notice=access_confirmed" },
			{ headers: { "Cache-Control": "no-store" } }
		)
	} catch (error) {
		if (error instanceof Response) return error
		if (error instanceof AgreementTemplateError)
			return Response.json({ error: error.code }, { status: error.status })
		if (error instanceof z.ZodError || error instanceof SyntaxError)
			return Response.json({ error: "invalid_representative_access" }, { status: 422 })
		return Response.json({ error: "save_failed" }, { status: 500 })
	}
}
