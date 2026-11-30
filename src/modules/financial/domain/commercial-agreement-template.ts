import { z } from "zod"
import { agreementTermsSchema } from "./commercial-agreement"

const scopeSchema = z.strictObject({
	line: z.literal("tour"),
	contractCountry: z.literal("BO"),
	collectionModel: z.literal("property_collect"),
	holderTypes: z.array(z.enum(["persona_natural", "entidad"])).min(1),
	language: z.literal("es"),
})

const templateIdentity = {
	key: z.string().trim().min(1).max(120),
	version: z.number().int().positive(),
	label: z.string().trim().min(1).max(200),
	scope: scopeSchema,
}

// A draft intentionally has no default economics, dates, or approval.
export const agreementTemplateDraftSchema = z.strictObject({
	...templateIdentity,
	status: z.literal("draft"),
	terms: z.object(agreementTermsSchema.shape).partial(),
})

export const publishedAgreementTemplateSchema = z.strictObject({
	...templateIdentity,
	status: z.literal("published"),
	terms: agreementTermsSchema,
	publication: z
		.strictObject({
			approvedBy: z.string().trim().min(1),
			approvalReference: z.string().trim().min(8),
			approvedAt: z.iso.datetime(),
			publishedAt: z.iso.datetime(),
		})
		.refine((value) => Date.parse(value.approvedAt) <= Date.parse(value.publishedAt)),
})

export const retiredAgreementTemplateSchema = publishedAgreementTemplateSchema.extend({
	status: z.literal("retired"),
})
export const agreementTemplateCatalogueSchema = z.array(
	z.union([
		agreementTemplateDraftSchema,
		publishedAgreementTemplateSchema,
		retiredAgreementTemplateSchema,
	])
)
const contextSchema = z.strictObject({
	line: z.string().min(1),
	contractCountry: z.string().regex(/^[A-Z]{2}$/),
	collectionModel: z.string().min(1),
	holderType: z.enum(["persona_natural", "entidad"]),
	language: z.string().min(1),
	onDate: z.iso.date(),
})

export type PublishedAgreementTemplate = z.infer<typeof publishedAgreementTemplateSchema>
export type TemplateSelection =
	| { status: "selected"; template: PublishedAgreementTemplate }
	| { status: "not_configured" | "conflict" | "invalid_configuration" }

/** Pure selection only: neither authorizes publication nor records consent. */
export function selectAgreementTemplate(catalogue: unknown, context: unknown): TemplateSelection {
	const parsed = agreementTemplateCatalogueSchema.safeParse(catalogue)
	const request = contextSchema.safeParse(context)
	if (!parsed.success || !request.success) return { status: "invalid_configuration" }
	const input = request.data
	const matches = parsed.data.filter(
		(template): template is PublishedAgreementTemplate =>
			template.status === "published" &&
			template.scope.line === input.line &&
			template.scope.contractCountry === input.contractCountry &&
			template.scope.collectionModel === input.collectionModel &&
			template.scope.language === input.language &&
			template.scope.holderTypes.includes(input.holderType) &&
			template.terms.effectiveFrom <= input.onDate &&
			template.terms.effectiveTo >= input.onDate &&
			template.publication.publishedAt.slice(0, 10) <= input.onDate
	)
	if (matches.length > 1) return { status: "conflict" }
	if (!matches.length) return { status: "not_configured" }
	return { status: "selected", template: matches[0] }
}
