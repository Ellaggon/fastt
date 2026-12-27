import { documentRenewalNotice, isProviderDocumentExpired } from "@/lib/provider-document-validity"

// Internal exception report only. The caller supplies the policy-selected subjects,
// issuer checks and local time zone. Never writes or grants a capability.
export type TourReviewTarget = {
	providerId: string
	subjectId: string
	requirementId: string
	document: null | { id: string; status: string; expiresAt: Date | null }
	check: null | {
		providerId: string
		subjectId: string
		requirementId: string
		documentId: string
		sourceRef: string
		checkedAt: Date
		// Explicit next review instant from the applicable rule, never inferred from expiry.
		reviewDueAt: Date | null
		status: "active" | "suspended" | "unknown"
	}
}

function exception(
	target: TourReviewTarget,
	now: Date,
	today: Date,
	serviceDay: Date,
	endsAt: Date
) {
	const { document, check } = target
	if (!document) return "missing"
	const bound =
		check &&
		check.providerId === target.providerId &&
		check.subjectId === target.subjectId &&
		check.requirementId === target.requirementId &&
		check.documentId === document.id
	if (bound && check.status === "suspended") return "suspended"
	if (document.status !== "verified") return "unverified"
	if (!document.expiresAt || !Number.isFinite(document.expiresAt.getTime())) return "expiry_unknown"
	if (isProviderDocumentExpired(document.expiresAt, today)) return "expired"
	if (isProviderDocumentExpired(document.expiresAt, serviceDay)) return "expires_before_service"
	if (
		!bound ||
		!check.sourceRef.trim() ||
		check.status !== "active" ||
		!Number.isFinite(check.checkedAt.getTime()) ||
		check.checkedAt > now
	)
		return "confirmation_needed"
	if (
		!check.reviewDueAt ||
		!Number.isFinite(check.reviewDueAt.getTime()) ||
		check.reviewDueAt <= now ||
		check.reviewDueAt <= endsAt
	)
		return "review_due"
	return null
}

export function tourEligibilityExceptions(
	targets: readonly TourReviewTarget[],
	now: Date,
	service: { endsAt: Date; timeZone: string }
) {
	const { endsAt, timeZone } = service
	if (
		!timeZone?.trim() ||
		!Number.isFinite(now.getTime()) ||
		!Number.isFinite(endsAt.getTime()) ||
		endsAt < now
	)
		throw Error("invalid_service_date")
	// Document expiry is a civil day. Issuer review deadlines remain exact instants.
	const formatter = new Intl.DateTimeFormat("en-US", {
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		timeZone,
	})
	function civilDay(at: Date) {
		const parts = Object.fromEntries(
			formatter.formatToParts(at).map((part) => [part.type, part.value])
		)
		return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)))
	}
	const today = civilDay(now)
	const day = civilDay(endsAt)
	if (!targets.length) throw Error("missing_review_targets")
	const tasks = new Map<
		string,
		{
			key: string
			reason: NonNullable<ReturnType<typeof exception>> | "renew_soon"
			requiresReview: boolean
		}
	>()
	for (const target of targets) {
		const { providerId, subjectId, requirementId, document } = target
		if (
			![providerId, subjectId, requirementId].every((id) => id.trim()) ||
			(document && !document.id.trim())
		)
			throw Error("invalid_review_target")
		const issue = exception(target, now, today, day, endsAt)
		const reasons: Array<NonNullable<typeof issue> | "renew_soon"> = issue ? [issue] : []
		if (document && documentRenewalNotice(document, today)?.kind === "due_soon")
			reasons.push("renew_soon")
		for (const reason of reasons) {
			const key = JSON.stringify([
				providerId,
				subjectId,
				requirementId,
				document?.id ?? null,
				reason,
			])
			tasks.set(key, { key, reason, requiresReview: reason !== "renew_soon" })
		}
	}
	return [...tasks.values()]
}
