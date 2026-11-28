import { and, db, eq, gt, isNull } from "@/shared/infrastructure/db/compat"
import {
	CommercialAgreementTemplate,
	CommercialAgreementSignerAuthorization,
} from "@/shared/infrastructure/db/schema/tables"
import { agreementReadiness } from "../../domain/agreement-readiness"
import { selectAgreementTemplate } from "../../domain/commercial-agreement-template"
import { readStandardAgreementSource } from "../../domain/standard-agreement-snapshot"
import {
	readCommercialAgreementIdentity,
	AgreementError,
	type AgreementRow,
} from "./CommercialAgreementRepository"
import { verifySigningAuthorization } from "./CommercialAgreementSignerRepository"
import { AgreementTemplateError } from "./CommercialAgreementTemplateRepository"

/** Read-only diagnosis. Commands must repeat their authoritative checks at submission. */
export async function readCommercialAgreementReadiness(input: {
	providerId: string
	enabled: boolean
	readFailed: boolean
	agreements: AgreementRow[]
	validity: string
	collectionModel: string
}) {
	const current =
		[...input.agreements]
			.sort((a, b) => b.version - a.version)
			.find((row) => ["requested", "offered"].includes(row.status)) ??
		input.agreements.find((row) => row.status === "accepted")
	const context = {
		...input,
		current: current
			? { status: current.status, standard: Boolean(readStandardAgreementSource(current)) }
			: null,
	}
	// A disabled deployment must not query tables that have not been migrated yet.
	if (!input.enabled || input.readFailed || current) return agreementReadiness(context)
	return db.transaction(async (tx) => {
		const identity = await readCommercialAgreementIdentity(tx, input.providerId).catch((error) => {
			if (error instanceof AgreementError && error.code === "holder_required") return null
			throw error
		})
		if (!identity) return agreementReadiness({ ...context, verified: false })
		const verified = Boolean(
			identity.sellerName &&
			identity.verification?.status === "approved" &&
			identity.holder.declarationStatus === "verified" &&
			identity.tax?.status === "verified"
		)
		const crossBorder = identity.holder.taxResidenceCountry !== identity.holder.holderCountry
		if (!verified || crossBorder || input.collectionModel !== "property_collect")
			return agreementReadiness({ ...context, verified, crossBorder })
		const now = new Date()
		const parts = new Intl.DateTimeFormat("en", {
			timeZone: identity.timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).formatToParts(now)
		const part = (type: string) => parts.find((value) => value.type === type)!.value
		const templates = await tx
			.select()
			.from(CommercialAgreementTemplate)
			.where(eq(CommercialAgreementTemplate.status, "published"))
		const selection = selectAgreementTemplate(
			templates.map((row) => row.payloadJson),
			{
				line: "tour",
				contractCountry: identity.holder.holderCountry,
				collectionModel: input.collectionModel,
				holderType: identity.holder.holderType,
				language: "es",
				onDate: `${part("year")}-${part("month")}-${part("day")}`,
			}
		)
		if (selection.status !== "selected")
			return agreementReadiness({ ...context, verified, selection: selection.status })
		if (new Date(selection.template.publication.publishedAt) > now)
			return agreementReadiness({ ...context, verified, selection: "not_configured" })
		const authorities = await tx
			.select()
			.from(CommercialAgreementSignerAuthorization)
			.where(
				and(
					eq(CommercialAgreementSignerAuthorization.providerId, input.providerId),
					isNull(CommercialAgreementSignerAuthorization.revokedAt),
					gt(CommercialAgreementSignerAuthorization.validUntil, now)
				)
			)
		let hasSigner = false
		for (const authority of authorities) {
			try {
				await verifySigningAuthorization(tx, input.providerId, authority.signerUserId, authority.id)
				hasSigner = true
				break
			} catch (error) {
				if (!(error instanceof AgreementTemplateError)) throw error
			}
		}
		return agreementReadiness({ ...context, verified, selection: "selected", hasSigner })
	})
}
