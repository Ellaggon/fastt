import type { CommercialEvidence } from "@/lib/commercial-policy/evaluate"
import {
	db,
	AuditEvent,
	eq,
	and,
	desc,
	inArray,
	DocumentDefinition,
	DocumentDefinitionVersion,
} from "@/shared/infrastructure/db/compat"
import { guideEvidenceWithStanding, standingSchema, type Standing } from "./tour-standing"
export const standingAction = "tour.issuer.review"
export function usesRehearsalIssuerStanding(productId?: string | null) {
	return Boolean(
		productId &&
		process.env.FASTT_WORKERS_PROFILE === "rehearsal" &&
		process.env.FASTT_DATA_ENV === "staging" &&
		productId === process.env.FASTT_WORKERS_REHEARSAL_PRODUCT
	)
}
async function latestStandings(ids: string[]) {
	const result = new Map<string, { revision: string; value: Standing | undefined }>()
	if (!ids.length) return result
	const rows = await db
		.select({ id: AuditEvent.id, file: AuditEvent.entityId, data: AuditEvent.afterJson })
		.from(AuditEvent)
		.where(
			and(
				eq(AuditEvent.action, standingAction),
				eq(AuditEvent.entityType, "ProviderDocument"),
				eq(AuditEvent.outcome, "succeeded"),
				inArray(AuditEvent.entityId, ids)
			)
		)
		.orderBy(desc(AuditEvent.createdAt), desc(AuditEvent.id))
	for (const row of rows)
		if (row.file && !result.has(row.file))
			result.set(row.file, { revision: row.id, value: standingSchema.safeParse(row.data).data })
	return result
}

export async function applyPreviewGuideStanding(
	evidence: CommercialEvidence[],
	now: Date
): Promise<CommercialEvidence[]> {
	const verified = evidence.filter((item) => item.status === "verified")
	const definitionIds = [
		...new Set(
			verified.flatMap((item) => (item.definitionVersionId ? [item.definitionVersionId] : []))
		),
	]
	const definitions = definitionIds.length
		? await db
				.select({ id: DocumentDefinitionVersion.id, key: DocumentDefinition.key })
				.from(DocumentDefinitionVersion)
				.innerJoin(
					DocumentDefinition,
					eq(DocumentDefinition.id, DocumentDefinitionVersion.definitionId)
				)
				.where(inArray(DocumentDefinitionVersion.id, definitionIds))
		: []
	const guideDefinitions = new Set(
		definitions
			.filter(
				({ key }) =>
					key === "bo.tour.guide_credential" ||
					(key.startsWith("cert.") && key.endsWith(".bo.tour.guide_credential"))
			)
			.map(({ id }) => id)
	)
	const guides = verified.filter(
		(item) =>
			item.type === "guide_credential" || guideDefinitions.has(item.definitionVersionId ?? "")
	)
	const reviews = await latestStandings(guides.map(({ id }) => id))
	const guideIds = new Set(guides.map(({ id }) => id))
	return evidence.map((item) =>
		guideIds.has(item.id) ? guideEvidenceWithStanding(item, reviews.get(item.id)?.value, now) : item
	)
}
