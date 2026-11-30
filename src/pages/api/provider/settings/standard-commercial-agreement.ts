import type { APIRoute } from "astro"
import { z } from "zod"
import { requireProviderSessionSurface } from "@/lib/auth/requireProvider"
import {
	AgreementError,
	AgreementTemplateError,
	acceptCommercialAgreement,
	prepareStandardCommercialAgreement,
	presentStandardCommercialAgreement,
	requestStandardCommercialAgreementReview,
} from "@/modules/financial/commercial-agreements"
import { invalidateProvider, invalidateProviderGovernance } from "@/lib/cache/invalidation"

const preparationSchema = z.strictObject({
	signerUserId: z.string().min(1),
	authorizationId: z.string().min(1),
})
const inputSchema = z.union([
	z.strictObject({
		action: z.literal("review"),
		agreementId: z.string().min(1).optional(),
		reason: z.string().trim().min(12).max(2000),
	}),
	preparationSchema,
	z.strictObject({
		action: z.literal("offer"),
		agreementId: z.string().min(1),
		termsHash: z.string().length(64),
	}),
	z.strictObject({
		action: z.literal("accept"),
		agreementId: z.string().min(1),
		termsHash: z.string().length(64),
		consent: z.literal(true),
	}),
])
export const POST: APIRoute = async ({ request }) => {
	try {
		if (
			request.headers.get("sec-fetch-site") === "cross-site" ||
			(request.headers.get("origin") &&
				request.headers.get("origin") !== new URL(request.url).origin)
		)
			return Response.json({ error: "invalid_origin" }, { status: 403 })
		const session = await requireProviderSessionSurface(request)
		const raw = await request.json()
		// Acceptance is authorized by the exact reviewed signer in the repository,
		// not by permission to edit the business profile.
		if (!session.provider.permissions?.canEditProfile && raw?.action !== "accept")
			return Response.json({ error: "forbidden" }, { status: 403 })
		const input = inputSchema.parse(raw)
		if ("action" in input) {
			if (input.action === "review") {
				const result = await requestStandardCommercialAgreementReview({
					agreementId: input.agreementId,
					reason: input.reason,
					providerId: session.provider.providerId,
					actorUserId: session.user.id,
				})
				await Promise.all([
					invalidateProvider(session.provider.providerId),
					invalidateProviderGovernance(session.provider.providerId),
				])
				return Response.json(
					{
						ok: true,
						agreementId: result.agreement.id,
						status: result.agreement.status,
						redirectTo:
							"/provider/settings/commercial-agreement?scope=tour&notice=review_requested",
					},
					{ headers: { "Cache-Control": "no-store" } }
				)
			}
			const agreement =
				input.action === "offer"
					? await presentStandardCommercialAgreement({
							...input,
							providerId: session.provider.providerId,
							actorUserId: session.user.id,
						})
					: await acceptCommercialAgreement({
							...input,
							providerId: session.provider.providerId,
							userId: session.user.id,
							providerSessionAuthenticated: true,
							requireReviewedSigningAuthority: true,
						})
			await Promise.all([
				invalidateProvider(session.provider.providerId),
				invalidateProviderGovernance(session.provider.providerId),
			])
			return Response.json(
				{
					ok: true,
					agreementId: agreement.id,
					status: agreement.status,
					redirectTo: `/provider/settings/commercial-agreement?scope=tour&notice=${input.action === "offer" ? "offer_ready" : "agreement_accepted"}`,
				},
				{ headers: { "Cache-Control": "no-store" } }
			)
		}
		const result = await prepareStandardCommercialAgreement({
			...input,
			providerId: session.provider.providerId,
			actorUserId: session.user.id,
		})
		await Promise.all([
			invalidateProvider(session.provider.providerId),
			invalidateProviderGovernance(session.provider.providerId),
		])
		return Response.json(
			{
				ok: true,
				agreementId: result.agreement.id,
				status: result.agreement.status,
				reused: result.reused,
				offered: false,
			},
			{ headers: { "Cache-Control": "no-store" } }
		)
	} catch (error) {
		if (error instanceof Response) return error
		if (error instanceof AgreementTemplateError || error instanceof AgreementError)
			return Response.json({ error: error.code }, { status: error.status })
		if (error instanceof z.ZodError || error instanceof SyntaxError)
			return Response.json({ error: "invalid_generation_request" }, { status: 422 })
		console.error("commercial_agreement.standard_preparation_failed")
		return Response.json({ error: "save_failed" }, { status: 500 })
	}
}
