import { z } from "zod"
import { and, db, eq, sql, AuditEvent } from "@/shared/infrastructure/db/compat"
import {
	CommercialAgreementTemplate,
	CommercialAgreementTemplateApproval,
} from "@/shared/infrastructure/db/schema/tables"
import {
	agreementTemplateDraftSchema,
	publishedAgreementTemplateSchema,
} from "../../domain/commercial-agreement-template"
import { agreementTermsSchema } from "../../domain/commercial-agreement"
import { commercialSnapshotHash } from "../../domain/standard-agreement-snapshot"
import {
	AgreementTemplateError,
	requireAgreementTemplateCatalogue,
} from "./CommercialAgreementTemplateRepository"

export const templateGovernanceInputSchema = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("approve"),
		templateId: z.string().min(1),
		expectedRevision: z.number().int().positive(),
		area: z.enum(["policy", "finance", "tour_operations"]),
		reference: z.string().trim().min(8).max(500),
	}),
	z.strictObject({
		action: z.literal("publish"),
		templateId: z.string().min(1),
		expectedRevision: z.number().int().positive(),
		confirmed: z.literal(true),
	}),
	z.strictObject({
		action: z.literal("retire"),
		templateId: z.string().min(1),
		expectedRevision: z.number().int().positive(),
		confirmed: z.literal(true),
		reason: z.string().trim().min(8).max(500),
	}),
])

export async function governAgreementTemplate(input: unknown, actorUserId: string) {
	requireAgreementTemplateCatalogue()
	const value = templateGovernanceInputSchema.parse(input)
	return db.transaction(async (tx) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended('commercial-template-catalogue', 0))`
		)
		const [row] = await tx
			.select()
			.from(CommercialAgreementTemplate)
			.where(eq(CommercialAgreementTemplate.id, value.templateId))
			.for("update")
		if (!row || row.revision !== value.expectedRevision)
			throw new AgreementTemplateError("template_revision_conflict")
		let result = row
		if (value.action === "retire") {
			if (row.status !== "published") throw new AgreementTemplateError("template_not_published")
			const payload = publishedAgreementTemplateSchema.parse(row.payloadJson)
			;[result] = await tx
				.update(CommercialAgreementTemplate)
				.set({
					status: "retired",
					payloadJson: { ...payload, status: "retired" },
					revision: row.revision + 1,
					updatedByUserId: actorUserId,
					updatedAt: new Date(),
				})
				.where(eq(CommercialAgreementTemplate.id, row.id))
				.returning()
		} else {
			if (row.status !== "draft") throw new AgreementTemplateError("template_not_draft")
			const draft = agreementTemplateDraftSchema.parse(row.payloadJson)
			agreementTermsSchema.parse(draft.terms)
			const hash = commercialSnapshotHash(draft)
			const approvals = await tx
				.select()
				.from(CommercialAgreementTemplateApproval)
				.where(
					and(
						eq(CommercialAgreementTemplateApproval.templateId, row.id),
						eq(CommercialAgreementTemplateApproval.revision, row.revision)
					)
				)
			if (value.action === "approve") {
				if (approvals.some((a) => a.area === value.area))
					throw new AgreementTemplateError("template_area_already_approved")
				await tx.insert(CommercialAgreementTemplateApproval).values({
					id: crypto.randomUUID(),
					templateId: row.id,
					revision: row.revision,
					area: value.area,
					payloadHash: hash,
					actorUserId,
					reference: value.reference,
				})
			} else {
				if (
					!["policy", "finance", "tour_operations"].every((area) =>
						approvals.some((a) => a.area === area && a.payloadHash === hash)
					)
				)
					throw new AgreementTemplateError("template_approvals_required", 422)
				const published = await tx
					.select()
					.from(CommercialAgreementTemplate)
					.where(eq(CommercialAgreementTemplate.status, "published"))
				for (const other of published) {
					const candidate = publishedAgreementTemplateSchema.parse(other.payloadJson)
					if (
						candidate.scope.line === draft.scope.line &&
						candidate.scope.contractCountry === draft.scope.contractCountry &&
						candidate.scope.collectionModel === draft.scope.collectionModel &&
						candidate.scope.language === draft.scope.language &&
						candidate.scope.holderTypes.some((type) => draft.scope.holderTypes.includes(type)) &&
						candidate.terms.effectiveFrom <= draft.terms.effectiveTo! &&
						candidate.terms.effectiveTo >= draft.terms.effectiveFrom!
					)
						throw new AgreementTemplateError("template_coverage_conflict")
				}
				const now = new Date()
				const payload = publishedAgreementTemplateSchema.parse({
					...draft,
					status: "published",
					publication: {
						approvedBy: actorUserId,
						approvedAt: new Date(
							Math.max(...approvals.map((a) => a.createdAt.getTime()))
						).toISOString(),
						publishedAt: now.toISOString(),
						approvalReference: approvals
							.sort((a, b) => a.area.localeCompare(b.area))
							.map((a) => `${a.area}=${a.reference}`)
							.join("; "),
					},
				})
				;[result] = await tx
					.update(CommercialAgreementTemplate)
					.set({
						status: "published",
						payloadJson: payload,
						revision: row.revision + 1,
						updatedByUserId: actorUserId,
						updatedAt: now,
					})
					.where(eq(CommercialAgreementTemplate.id, row.id))
					.returning()
			}
		}
		await tx.insert(AuditEvent).values({
			id: crypto.randomUUID(),
			requestId: crypto.randomUUID(),
			actorUserId,
			action: `commercial_template.${value.action}`,
			entityType: "CommercialAgreementTemplate",
			entityId: row.id,
			riskLevel: "high",
			beforeJson: { revision: row.revision, status: row.status },
			afterJson: { revision: result.revision, status: result.status, ...value },
		})
		return result
	})
}
