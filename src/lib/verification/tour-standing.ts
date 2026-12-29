import { documentCivilDay } from "@/lib/provider-document-validity"
import { z } from "zod"
export const standingSchema = z
	.object({
		status: z.enum(["active", "unknown", "suspended"]),
		sourceKind: z
			.enum([
				"issuer_confirmation",
				"sanction_decision",
				"reinstatement_decision",
				"receipt",
				"directory",
				"other",
			])
			.optional(),
		issuer: z.string().trim().min(3).max(120),
		sourceRef: z
			.string()
			.trim()
			.min(3)
			.max(150)
			.regex(/^[\p{L}\p{N} ._/-]+$/u),
		checkedAt: z.string().datetime({ offset: true }),
		periodStart: z.string().date().or(z.literal("")),
		periodEnd: z.string().date().or(z.literal("")),
		reviewDueAt: z.string().datetime({ offset: true }).or(z.literal("")),
	})
	.superRefine((v, ctx) => {
		const day = v.checkedAt.slice(0, 10)
		if (
			Date.parse(v.checkedAt) > Date.now() ||
			Boolean(v.periodStart) !== Boolean(v.periodEnd) ||
			v.periodStart > v.periodEnd ||
			(v.reviewDueAt && Date.parse(v.reviewDueAt) <= Date.parse(v.checkedAt)) ||
			(v.status === "active" &&
				(!v.periodStart || v.periodStart > day || v.periodEnd < day || !v.reviewDueAt))
		)
			ctx.addIssue({
				code: "custom",
				message: "Revisa las fechas de comprobación, período y próxima revisión.",
			})
	})
export type Standing = z.infer<typeof standingSchema>

/** Older reviews stay readable. Each new determination requires a classified source. */
export function canRecordTourStanding(next: Standing, previous?: Standing) {
	if (!next.sourceKind) return false
	if (previous?.status === "suspended" && next.status === "unknown") return false
	if (next.status === "unknown") return true
	if (next.status === "suspended")
		return next.sourceKind === "sanction_decision" || next.sourceKind === "issuer_confirmation"
	if (next.sourceKind !== "issuer_confirmation" && next.sourceKind !== "reinstatement_decision")
		return false
	return (
		previous?.status !== "suspended" || Date.parse(next.checkedAt) > Date.parse(previous.checkedAt)
	)
}

/** Scope a positive determination to the dates actually confirmed by the issuer. */
export function hasCurrentGuideStanding(review: Standing | undefined, now: Date) {
	if (review?.status !== "active" || !canRecordTourStanding(review)) return false
	const day = documentCivilDay(now, "America/La_Paz").toISOString().slice(0, 10)
	return (
		Date.parse(review.checkedAt) <= +now &&
		review.periodStart <= day &&
		day <= review.periodEnd &&
		Date.parse(review.reviewDueAt) > +now
	)
}

export function guideEvidenceWithStanding<T extends { status: string }>(
	evidence: T,
	review: Standing | undefined,
	now: Date
): T {
	return evidence.status === "verified" && !hasCurrentGuideStanding(review, now)
		? { ...evidence, status: "pending" }
		: evidence
}
