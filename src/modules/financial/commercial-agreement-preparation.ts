import {
	and,
	db,
	eq,
	sql,
	isNotNull,
	ProviderCommercialLine,
	ProviderAuditLog,
} from "@/shared/infrastructure/db/compat"
import { commercialAgreementRollout } from "./commercial-agreement-rollout"

export function agreementPreparationAvailable(
	env: Record<string, string | undefined> = process.env
) {
	return (
		env.FASTT_TOUR_AGREEMENT_MODE === "prepare" &&
		Boolean(env.FASTT_TOUR_AGREEMENT_APPROVAL_REFERENCE?.trim())
	)
}

/** Preparation grants never change the independent enforcement rollout. */
export async function commercialAgreementAccess(providerId: string) {
	const rollout = commercialAgreementRollout(providerId)
	if (rollout.enabled || !agreementPreparationAvailable()) return rollout
	const [line] = await db
		.select({ enabledAt: ProviderCommercialLine.agreementPreparationEnabledAt })
		.from(ProviderCommercialLine)
		.where(
			and(
				eq(ProviderCommercialLine.providerId, providerId),
				eq(ProviderCommercialLine.line, "tour")
			)
		)
		.limit(1)
	return { ...rollout, enabled: Boolean(line?.enabledAt), enforce: false }
}

export async function enableCommercialAgreementPreparation(
	providerId: string,
	actorUserId: string
) {
	if (!agreementPreparationAvailable()) throw new Error("agreement_preparation_unavailable")
	return db.transaction(async (tx) => {
		await tx.execute(
			sql`SELECT "id" FROM "ProviderCommercialLine" WHERE "providerId" = ${providerId} AND "line" = 'tour' FOR UPDATE`
		)
		const [existing] = await tx
			.select()
			.from(ProviderCommercialLine)
			.where(
				and(
					eq(ProviderCommercialLine.providerId, providerId),
					eq(ProviderCommercialLine.line, "tour")
				)
			)
		if (!existing) throw new Error("tour_commercial_line_required")
		if (existing.agreementPreparationEnabledAt) return
		const updated = await tx
			.update(ProviderCommercialLine)
			.set({
				agreementPreparationEnabledAt: new Date(),
				agreementPreparationEnabledByUserId: actorUserId,
			})
			.where(
				and(
					eq(ProviderCommercialLine.providerId, providerId),
					eq(ProviderCommercialLine.line, "tour")
				)
			)
			.returning({ id: ProviderCommercialLine.id })
		if (!updated.length) throw new Error("tour_commercial_line_required")
		await tx.insert(ProviderAuditLog).values({
			id: crypto.randomUUID(),
			providerId,
			actorUserId,
			action: "commercial_agreement.preparation_enabled",
			entityType: "ProviderCommercialLine",
			entityId: existing.id,
			afterJson: { line: "tour", mode: "prepare", enforce: false },
			riskLevel: "high",
		})
	})
}

export async function preparedAgreementProviderIds() {
	const rollout = commercialAgreementRollout()
	if (!agreementPreparationAvailable()) return rollout.providerIds
	const rows = await db
		.select({ providerId: ProviderCommercialLine.providerId })
		.from(ProviderCommercialLine)
		.where(
			and(
				eq(ProviderCommercialLine.line, "tour"),
				isNotNull(ProviderCommercialLine.agreementPreparationEnabledAt)
			)
		)
	return [...new Set([...rollout.providerIds, ...rows.map((row) => row.providerId)])]
}
