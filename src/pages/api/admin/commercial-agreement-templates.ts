import type { APIRoute } from "astro"
import { ZodError } from "zod"
import { requireInternalPermission } from "@/lib/auth/internal-authorization"
import { requireRecentInternalAuthentication } from "@/lib/auth/internal-step-up"
import {
	AgreementTemplateError,
	listAgreementTemplates,
	requireAgreementTemplateCatalogue,
	saveAgreementTemplateDraft,
} from "@/modules/financial/commercial-agreements"

function failure(error: unknown) {
	if (error instanceof Response) return error
	if (error instanceof AgreementTemplateError)
		return Response.json({ error: error.code }, { status: error.status })
	if (error instanceof ZodError || error instanceof SyntaxError)
		return Response.json({ error: "invalid_template" }, { status: 422 })
	console.error("commercial_template.command_failed")
	return Response.json({ error: "template_save_failed" }, { status: 500 })
}

export const GET: APIRoute = async ({ request, url }) => {
	try {
		await requireInternalPermission(request, "commercial_policy.finance.approve", {
			type: "global",
		})
		requireAgreementTemplateCatalogue()
		return Response.json(
			await listAgreementTemplates(Number(url.searchParams.get("page") ?? "1")),
			{
				headers: { "Cache-Control": "no-store" },
			}
		)
	} catch (error) {
		return failure(error)
	}
}

export const POST: APIRoute = async ({ request }) => {
	try {
		if (
			request.headers.get("sec-fetch-site") === "cross-site" ||
			(request.headers.get("origin") &&
				request.headers.get("origin") !== new URL(request.url).origin)
		)
			return Response.json({ error: "invalid_origin" }, { status: 403 })
		const principal = await requireInternalPermission(
			request,
			"commercial_policy.finance.approve",
			{ type: "global" }
		)
		await requireRecentInternalAuthentication({ request, user: principal.user })
		requireAgreementTemplateCatalogue()
		const saved = await saveAgreementTemplateDraft(await request.json(), principal.user.id)
		return Response.json(
			{
				ok: true,
				id: saved.id,
				revision: saved.revision,
				status: "draft",
				redirectTo: `/admin/commercial-agreement-templates?templateId=${encodeURIComponent(saved.id)}&notice=saved`,
			},
			{
				headers: { "Cache-Control": "no-store" },
			}
		)
	} catch (error) {
		return failure(error)
	}
}
