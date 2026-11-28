import type { APIRoute } from "astro"
import { ZodError } from "zod"
import {
	requireInternalPermission,
	type InternalPermission,
} from "@/lib/auth/internal-authorization"
import { requireRecentInternalAuthentication } from "@/lib/auth/internal-step-up"
import {
	AgreementTemplateError,
	governAgreementTemplate,
	templateGovernanceInputSchema,
} from "@/modules/financial/commercial-agreements"

export const POST: APIRoute = async ({ request }) => {
	try {
		if (
			request.headers.get("sec-fetch-site") === "cross-site" ||
			(request.headers.get("origin") &&
				request.headers.get("origin") !== new URL(request.url).origin)
		)
			return Response.json({ error: "invalid_origin" }, { status: 403 })
		const input = templateGovernanceInputSchema.parse(await request.json())
		const permission: InternalPermission =
			input.action === "approve"
				? (
						{
							policy: "commercial_policy.policy.approve",
							finance: "commercial_policy.finance.approve",
							tour_operations: "commercial_policy.tour_operations.approve",
						} as const
					)[input.area]
				: input.action === "publish"
					? "policy.publish"
					: "commercial_policy.retire"
		const principal = await requireInternalPermission(request, permission, { type: "global" })
		await requireRecentInternalAuthentication({ request, user: principal.user })
		const row = await governAgreementTemplate(input, principal.user.id)
		return Response.json(
			{
				ok: true,
				status: row.status,
				revision: row.revision,
				redirectTo: `/admin/commercial-agreement-templates?templateId=${encodeURIComponent(row.id)}&notice=${input.action}`,
			},
			{ headers: { "Cache-Control": "no-store" } }
		)
	} catch (error) {
		if (error instanceof Response) return error
		if (error instanceof AgreementTemplateError)
			return Response.json({ error: error.code }, { status: error.status })
		if (error instanceof ZodError || error instanceof SyntaxError)
			return Response.json({ error: "template_terms_incomplete" }, { status: 422 })
		console.error("commercial_template.governance_failed")
		return Response.json({ error: "save_failed" }, { status: 500 })
	}
}
