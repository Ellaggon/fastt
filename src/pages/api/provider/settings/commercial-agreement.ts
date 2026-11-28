import type { APIRoute } from "astro"
import { commercialAgreementAccess } from "@/modules/financial/commercial-agreement-preparation"
import { requireRecentSessionAuthentication } from "@/lib/auth/internal-step-up"
import { requireProviderSessionSurface } from "@/lib/auth/requireProvider"
import { invalidateProvider, invalidateProviderGovernance } from "@/lib/cache/invalidation"
import {
	AgreementError,
	AgreementTemplateError,
	acceptCommercialAgreement,
	requestCommercialAgreement,
	requestCommercialAgreementCorrection,
	standardAgreementGenerationAvailable,
} from "@/modules/financial/commercial-agreements"

export const POST: APIRoute = async ({ request }) => {
	try {
		if (
			request.headers.get("sec-fetch-site") === "cross-site" ||
			(request.headers.get("origin") &&
				request.headers.get("origin") !== new URL(request.url).origin)
		)
			return Response.json({ error: "invalid_origin" }, { status: 403 })
		const session = await requireProviderSessionSurface(request)
		const form = await request.formData()
		if (!session.provider.permissions?.canEditProfile)
			return Response.json({ error: "forbidden" }, { status: 403 })
		const providerId = session.provider.providerId
		if (!(await commercialAgreementAccess(providerId)).enabled)
			return Response.json({ error: "commercial_agreements_disabled" }, { status: 404 })
		const action = form.get("action")
		if (action === "request") await requestCommercialAgreement(providerId, session.user.id)
		else if (action === "correction")
			await requestCommercialAgreementCorrection(
				providerId,
				String(form.get("agreementId") ?? ""),
				session.user.id,
				String(form.get("reason") ?? "")
			)
		else if (action === "accept") {
			const standardMfa = standardAgreementGenerationAvailable()
			if (standardMfa) await requireRecentSessionAuthentication({ request, user: session.user })
			await acceptCommercialAgreement({
				providerId,
				userId: session.user.id,
				agreementId: String(form.get("agreementId") ?? ""),
				termsHash: String(form.get("termsHash") ?? ""),
				consent: form.get("consent") === "on",
				standardAcceptanceMfaVerified: standardMfa,
			})
		} else return Response.json({ error: "invalid_action" }, { status: 422 })
		await Promise.all([invalidateProvider(providerId), invalidateProviderGovernance(providerId)])
		return Response.json({ ok: true })
	} catch (error) {
		if (error instanceof Response) return error
		if (error instanceof AgreementError || error instanceof AgreementTemplateError)
			return Response.json({ error: error.code }, { status: error.status })
		console.error("commercial_agreement.provider_failed", error)
		return Response.json({ error: "save_failed" }, { status: 500 })
	}
}
