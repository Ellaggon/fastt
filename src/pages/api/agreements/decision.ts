import type { APIRoute } from "astro"
import { z } from "zod"
import { requireAuth } from "@/lib/auth/requireAuth"
import { and, db, eq } from "@/shared/infrastructure/db/compat"
import { ProviderCommercialAgreement } from "@/shared/infrastructure/db/schema/tables"
import {
	AgreementError,
	AgreementTemplateError,
	acceptCommercialAgreement,
	presentStandardCommercialAgreement,
	prepareStandardCommercialAgreement,
	readStandardAgreementSource,
	hasRepresentativeAccess,
} from "@/modules/financial/commercial-agreements"

const decisionSchema = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("generate"),
		providerId: z.string().min(1),
		authorizationId: z.string().min(1),
	}),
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
		const input = decisionSchema.parse(await request.json())
		const user = await requireAuth(request)
		if (input.action === "generate") {
			if (!(await db.transaction((tx) => hasRepresentativeAccess(tx, input.providerId, user.id))))
				throw new AgreementTemplateError("representative_access_unavailable", 403)
			await prepareStandardCommercialAgreement({
				providerId: input.providerId,
				authorizationId: input.authorizationId,
				actorUserId: user.id,
				signerUserId: user.id,
			})
			return Response.json(
				{ ok: true, redirectTo: "/agreements?notice=saved" },
				{ headers: { "Cache-Control": "no-store" } }
			)
		}
		const row = await db.transaction(async (tx) => {
			const [agreement] = await tx
				.select()
				.from(ProviderCommercialAgreement)
				.where(
					and(
						eq(ProviderCommercialAgreement.id, input.agreementId),
						eq(ProviderCommercialAgreement.authorizedSignerUserId, user.id)
					)
				)
			if (
				!agreement ||
				!readStandardAgreementSource(agreement) ||
				!(await hasRepresentativeAccess(tx, agreement.providerId, user.id))
			)
				throw new AgreementTemplateError("representative_access_unavailable", 403)
			return agreement
		})
		if (input.action === "accept") {
			await acceptCommercialAgreement({
				...input,
				providerId: row.providerId,
				userId: user.id,
				providerSessionAuthenticated: true,
				requireReviewedSigningAuthority: true,
			})
		} else {
			await presentStandardCommercialAgreement({
				...input,
				providerId: row.providerId,
				actorUserId: user.id,
			})
		}
		return Response.json(
			{
				ok: true,
				redirectTo: `/agreements?notice=${input.action === "accept" ? "agreement_accepted" : "offer_ready"}`,
			},
			{ headers: { "Cache-Control": "no-store" } }
		)
	} catch (error) {
		if (error instanceof Response) return error
		if (error instanceof AgreementTemplateError || error instanceof AgreementError)
			return Response.json({ error: error.code }, { status: error.status })
		if (error instanceof z.ZodError || error instanceof SyntaxError)
			return Response.json({ error: "invalid_generation_request" }, { status: 422 })
		return Response.json({ error: "save_failed" }, { status: 500 })
	}
}
