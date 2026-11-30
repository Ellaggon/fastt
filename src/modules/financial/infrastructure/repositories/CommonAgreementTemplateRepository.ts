import {
	and,
	db,
	eq,
	Provider,
	ProviderHolderProfile,
	ProviderCommercialLine,
	ProviderProfile,
} from "@/shared/infrastructure/db/compat"
import { CommercialAgreementTemplate } from "@/shared/infrastructure/db/schema/tables"
import {
	selectAgreementTemplate,
	type PublishedAgreementTemplate,
} from "../../domain/commercial-agreement-template"
import { commercialAgreementAccess } from "../../commercial-agreement-preparation"

export type CommonAgreementPreview =
	| { status: "selected"; template: PublishedAgreementTemplate; sellerName: string }
	| {
			status:
				| "disabled"
				| "not_applicable"
				| "profile_required"
				| "not_configured"
				| "conflict"
				| "invalid_configuration"
				| "read_failed"
	  }

/** Read-only. The caller must authorize access to this provider; never creates an agreement. */
export async function readCommonAgreementTemplate(
	providerId: string
): Promise<CommonAgreementPreview> {
	if (
		process.env.FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED !== "true" ||
		!(await commercialAgreementAccess(providerId)).enabled
	)
		return { status: "disabled" }
	return db.transaction(async (tx) => {
		const [holder] = await tx
			.select()
			.from(ProviderHolderProfile)
			.where(eq(ProviderHolderProfile.providerId, providerId))
		const [line] = await tx
			.select()
			.from(ProviderCommercialLine)
			.where(
				and(
					eq(ProviderCommercialLine.providerId, providerId),
					eq(ProviderCommercialLine.line, "tour")
				)
			)
		const [profile] = await tx
			.select({ timezone: ProviderProfile.timezone })
			.from(ProviderProfile)
			.where(eq(ProviderProfile.providerId, providerId))
		const [provider] = await tx
			.select({ legalName: Provider.legalName })
			.from(Provider)
			.where(eq(Provider.id, providerId))
		if (!line) return { status: "not_applicable" }
		if (!holder || !provider) return { status: "profile_required" }
		const now = new Date()
		const parts = new Intl.DateTimeFormat("en", {
			timeZone: profile?.timezone ?? "America/La_Paz",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).formatToParts(now)
		const part = (type: string) => parts.find((value) => value.type === type)!.value
		const templates = await tx
			.select({ payload: CommercialAgreementTemplate.payloadJson })
			.from(CommercialAgreementTemplate)
			.where(eq(CommercialAgreementTemplate.status, "published"))
		const selection = selectAgreementTemplate(
			templates.map((row) => row.payload),
			{
				line: line.line,
				contractCountry: holder.holderCountry,
				collectionModel: line.collectionModel,
				holderType: holder.holderType,
				language: "es",
				onDate: `${part("year")}-${part("month")}-${part("day")}`,
			}
		)
		if (selection.status !== "selected") return selection
		if (new Date(selection.template.publication.publishedAt) > now)
			return { status: "not_configured" }
		return {
			status: "selected",
			template: selection.template,
			sellerName: provider.legalName ?? "",
		}
	})
}
