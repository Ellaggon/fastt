import { z } from "zod"
import { and, db, desc, eq, sql, AuditEvent } from "@/shared/infrastructure/db/compat"
import { CommercialAgreementTemplate } from "@/shared/infrastructure/db/schema/tables"
import {
	agreementTemplateDraftSchema,
	agreementTemplateCatalogueSchema,
	selectAgreementTemplate,
} from "../../domain/commercial-agreement-template"

export class AgreementTemplateError extends Error {
	constructor(
		public code: string,
		public status = 409
	) {
		super(code)
	}
}

export function requireAgreementTemplateCatalogue() {
	if (process.env.FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED !== "true")
		throw new AgreementTemplateError("template_catalogue_disabled", 404)
}

export const saveAgreementTemplateDraftSchema = z.strictObject({
	draft: agreementTemplateDraftSchema,
	// Zero creates a version; a positive value is the exact revision being edited.
	expectedRevision: z.number().int().nonnegative(),
})

export async function saveAgreementTemplateDraft(input: unknown, actorUserId: string) {
	requireAgreementTemplateCatalogue()
	const { draft, expectedRevision } = saveAgreementTemplateDraftSchema.parse(input)
	const actor = z.string().trim().min(1).parse(actorUserId)
	return db.transaction(async (tx) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`agreement-template:${draft.key}`}, 0))`
		)
		const [existing] = await tx
			.select()
			.from(CommercialAgreementTemplate)
			.where(
				and(
					eq(CommercialAgreementTemplate.key, draft.key),
					eq(CommercialAgreementTemplate.version, draft.version)
				)
			)
		if (existing && (existing.status !== "draft" || existing.revision !== expectedRevision))
			throw new AgreementTemplateError("template_revision_conflict")
		if (!existing) {
			const [latest] = await tx
				.select({ version: CommercialAgreementTemplate.version })
				.from(CommercialAgreementTemplate)
				.where(eq(CommercialAgreementTemplate.key, draft.key))
				.orderBy(desc(CommercialAgreementTemplate.version))
				.limit(1)
			if (expectedRevision !== 0 || draft.version !== (latest?.version ?? 0) + 1)
				throw new AgreementTemplateError("template_version_conflict")
		}
		const values = { payloadJson: draft, updatedByUserId: actor, updatedAt: new Date() }
		const [saved] = existing
			? await tx
					.update(CommercialAgreementTemplate)
					.set({ ...values, revision: existing.revision + 1 })
					.where(
						and(
							eq(CommercialAgreementTemplate.id, existing.id),
							eq(CommercialAgreementTemplate.revision, expectedRevision)
						)
					)
					.returning()
			: await tx
					.insert(CommercialAgreementTemplate)
					.values({
						...values,
						id: crypto.randomUUID(),
						key: draft.key,
						version: draft.version,
						status: "draft",
						revision: 1,
						createdByUserId: actor,
					})
					.returning()
		if (!saved) throw new AgreementTemplateError("template_revision_conflict")
		await tx.insert(AuditEvent).values({
			id: crypto.randomUUID(),
			requestId: crypto.randomUUID(),
			actorUserId: actor,
			action: existing ? "commercial_template.draft_updated" : "commercial_template.draft_created",
			entityType: "CommercialAgreementTemplate",
			entityId: saved.id,
			riskLevel: "high",
			beforeJson: existing ? { revision: existing.revision } : null,
			afterJson: {
				key: draft.key,
				version: draft.version,
				revision: saved.revision,
				status: "draft",
			},
		})
		return saved
	})
}

export async function listAgreementTemplates(page = 1) {
	requireAgreementTemplateCatalogue()
	const index = z.number().int().min(1).max(100000).parse(page)
	const rows = await db
		.select()
		.from(CommercialAgreementTemplate)
		.orderBy(CommercialAgreementTemplate.key, desc(CommercialAgreementTemplate.version))
		.limit(51)
		.offset((index - 1) * 50)
	return { items: rows.slice(0, 50), hasMore: rows.length > 50, page: index }
}

/** Preview only. No provider consent, offer, operational admission or payments. */
export async function previewAgreementTemplateSelection(context: unknown) {
	requireAgreementTemplateCatalogue()
	const rows = await db
		.select({ payload: CommercialAgreementTemplate.payloadJson })
		.from(CommercialAgreementTemplate)
		.where(eq(CommercialAgreementTemplate.status, "published"))
	const catalogue = agreementTemplateCatalogueSchema.safeParse(rows.map((row) => row.payload))
	if (!catalogue.success) return { status: "invalid_configuration" as const }
	return selectAgreementTemplate(catalogue.data, context)
}
