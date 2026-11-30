import type { APIRoute } from "astro"
import {
	commercialAgreementAccess,
	enableCommercialAgreementPreparation,
} from "@/modules/financial/commercial-agreement-preparation"
import { ZodError } from "zod"
import { requireInternalPermission } from "@/lib/auth/internal-authorization"
import { requireRecentInternalAuthentication } from "@/lib/auth/internal-step-up"
import { invalidateProvider, invalidateProviderGovernance } from "@/lib/cache/invalidation"
import {
	AgreementError,
	AgreementTemplateError,
	withdrawCommercialAgreement,
} from "@/modules/financial/commercial-agreements"

export const POST: APIRoute = async ({ request }) => {
	try {
		if (
			request.headers.get("sec-fetch-site") === "cross-site" ||
			(request.headers.get("origin") &&
				request.headers.get("origin") !== new URL(request.url).origin)
		)
			return Response.json({ error: "invalid_origin" }, { status: 403 })
		const form = await request.formData()
		const providerId = String(form.get("providerId") ?? "")
		const principal = await requireInternalPermission(
			request,
			"commercial_policy.finance.approve",
			{ type: "provider", id: providerId }
		)
		await requireRecentInternalAuthentication({ request, user: principal.user })
		if (form.get("action") === "enable_preparation") {
			if (form.get("confirmPreparation") !== "true")
				return Response.json({ error: "confirmation_required" }, { status: 422 })
			await enableCommercialAgreementPreparation(providerId, principal.user.id)
			await Promise.all([invalidateProvider(providerId), invalidateProviderGovernance(providerId)])
			return Response.json({
				ok: true,
				redirectTo: `/admin/commercial-agreements?providerId=${encodeURIComponent(providerId)}&notice=preparation_enabled`,
			})
		}
		if (!(await commercialAgreementAccess(providerId)).enabled)
			return Response.json({ error: "commercial_agreements_disabled" }, { status: 404 })
		const agreementId = String(form.get("agreementId") ?? "")
		if (form.get("action") === "close_legacy_request") {
			if (form.get("confirmTransition") !== "true")
				return Response.json({ error: "confirmation_required" }, { status: 422 })
			await withdrawCommercialAgreement(providerId, agreementId, principal.user.id, {
				intent: "legacy_transition",
			})
			await Promise.all([invalidateProvider(providerId), invalidateProviderGovernance(providerId)])
			return Response.json({
				ok: true,
				redirectTo: `/admin/commercial-agreements?providerId=${encodeURIComponent(providerId)}&notice=legacy_request_closed`,
			})
		} else if (form.get("action") === "withdraw")
			await withdrawCommercialAgreement(providerId, agreementId, principal.user.id)
		else if (form.get("action") === "offer")
			return Response.json(
				{
					error: "manual_agreement_creation_removed",
					redirectTo: "/admin/commercial-agreement-templates",
				},
				{ status: 410 }
			)
		else return Response.json({ error: "invalid_action" }, { status: 422 })
		await Promise.all([invalidateProvider(providerId), invalidateProviderGovernance(providerId)])
		return Response.json({ ok: true })
	} catch (error) {
		if (error instanceof Response) return error
		if (error instanceof Error && error.message === "agreement_preparation_unavailable")
			return Response.json(
				{ error: error.message, message: "La preparación no está habilitada en este despliegue." },
				{ status: 503 }
			)
		if (error instanceof Error && error.message === "tour_commercial_line_required")
			return Response.json(
				{ error: error.message, message: "El proveedor debe tener una línea Tours registrada." },
				{ status: 422 }
			)
		if (error instanceof AgreementError || error instanceof AgreementTemplateError)
			return Response.json({ error: error.code }, { status: error.status })
		if (error instanceof ZodError)
			return Response.json(
				{
					error: "invalid_terms",
					message: "Revisa los campos obligatorios y la vigencia de la propuesta.",
					fieldErrors: Object.fromEntries(
						error.issues.map((issue) => [
							String(issue.path[0]),
							"Revisa este valor y las fechas del acuerdo.",
						])
					),
				},
				{ status: 422 }
			)
		console.error("commercial_agreement.admin_failed", error)
		return Response.json({ error: "save_failed" }, { status: 500 })
	}
}
