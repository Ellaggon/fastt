export type ReviewFile = {
	id: string
	providerId: string
	status: string
	subjectType: string
	subjectReference: string | null
	expiresAt: Date | null
	definition?: { key: string; label: string } | null
}
import { tourEligibilityExceptions } from "./tour-eligibility-review"

const labels = {
	missing: "Falta el documento",
	unverified: "Verificación pendiente o rechazada",
	expiry_unknown: "Confirmar vencimiento con el emisor",
	expired: "Documento vencido",
	expires_before_service: "Vence antes del servicio",
	confirmation_needed: "Falta comprobar la habilitación con el emisor",
	review_due: "Actualizar la comprobación de habilitación",
	suspended: "Suspensión registrada",
	renew_soon: "Renovación próxima",
}

// Current-file triage only. A verified upload does not certify issuer standing.
export function tourReviewInbox(providerId: string, documents: ReviewFile[], now: Date) {
	const rows = new Map<
		string,
		{ id: string; label: string; reason: string; requiresReview: boolean }
	>()
	for (const doc of documents) {
		const key = doc.definition?.key
		if (
			doc.providerId !== providerId ||
			doc.status === "superseded" ||
			(key !== "bo.tour.guide_credential" && key !== "bo.tour.operator_authorization")
		)
			continue
		const tasks = tourEligibilityExceptions(
			[
				{
					providerId,
					subjectId:
						doc.subjectReference?.trim() || (doc.subjectType === "provider" ? providerId : doc.id),
					requirementId: key,
					document: doc,
					check: null,
				},
			],
			now,
			{ endsAt: now, timeZone: "America/La_Paz" }
		)
		for (const task of tasks)
			rows.set(task.key, {
				id: doc.id,
				label: doc.definition!.label,
				reason: labels[task.reason],
				requiresReview: task.requiresReview,
			})
	}
	return [...rows.values()].sort((a, b) => Number(b.requiresReview) - Number(a.requiresReview))
}
