import { tourPerformance } from "@/shared/domain/tour-performance"

type Actor = { role: "provider" | "guide"; id: string }
// One resolved snapshot per booking, rebuilt after a dispute or reassignment.
// Do not accept these records directly from a supplier.
export type TourOutcome = {
	bookingId: string
	providerId: string
	guideIds: readonly string[]
	departureId: string
	serviceAt: Date
	booking: Parameters<typeof tourPerformance>[0]
	report: { reference: string; independentlyVerified: boolean; reportedAt?: Date } | null
	disputed: boolean
	resolution?: "completed" | "excluded" | "provider_failure"
	failure: null | { actor: Actor; decisionRef: string }
}

function classify(row: TourOutcome, subject: Actor, now: Date) {
	if (row.disputed) return "pending"
	if (row.resolution === "excluded") return "excluded"
	if (row.resolution === "provider_failure")
		return subject.role === "provider" &&
			row.failure?.actor.id === subject.id &&
			row.failure.actor.role === "provider" &&
			row.failure.decisionRef.trim()
			? "failure"
			: "excluded"
	const declaration = row.report?.reportedAt
	if (
		declaration &&
		(!Number.isFinite(+declaration) || declaration > now || declaration < row.serviceAt)
	)
		return "pending"
	const performance = tourPerformance(row.booking, row.report)
	if (performance.status === "cancelled" || performance.status === "no_show") {
		if (!row.failure?.decisionRef.trim()) return "excluded"
		return row.failure.actor.role === subject.role && row.failure.actor.id === subject.id
			? "failure"
			: "excluded"
	}
	if (
		row.failure ||
		row.booking.status !== "confirmed" ||
		!row.booking.checkedInAt ||
		(performance.status !== "completed" && !declaration) ||
		!row.report?.independentlyVerified ||
		!performance.evidenceId?.trim()
	)
		return "pending"
	return "completed"
}

function tally(rows: TourOutcome[], subject: Actor, now: Date) {
	const departures = new Set<string>()
	const counts = { completed: 0, failure: 0, excluded: 0, pending: 0 }
	for (const row of rows) {
		const result = classify(row, subject, now)
		counts[result]++
		if (result === "completed") departures.add(JSON.stringify([row.providerId, row.departureId]))
	}
	const denominator = counts.completed + counts.failure
	return {
		...counts,
		departures: departures.size,
		denominator,
		completionPercent: denominator
			? Math.round((10000 * counts.completed) / denominator) / 100
			: null,
	}
}

// Internal metrics only. No ranking, permission change or financial effect.
export function tourReputation(rows: readonly TourOutcome[], subject: Actor, now: Date) {
	if (!subject.id.trim() || !Number.isFinite(now.getTime())) throw Error("invalid_subject_or_time")
	const distinct = new Map<string, TourOutcome>()
	for (const row of rows) {
		if (
			!row.bookingId.trim() ||
			!row.providerId.trim() ||
			!row.departureId.trim() ||
			!Number.isFinite(row.serviceAt.getTime())
		)
			throw Error("invalid_outcome")
		if (distinct.has(row.bookingId)) throw Error("duplicate_booking_snapshot")
		distinct.set(row.bookingId, row)
	}
	const history = [...distinct.values()].filter(
		(row) =>
			row.serviceAt <= now &&
			(subject.role === "provider"
				? row.providerId === subject.id
				: row.guideIds.includes(subject.id))
	)
	const since = now.getTime() - 90 * 86400000
	return {
		history: tally(history, subject, now),
		last90Days: tally(
			history.filter((r) => r.serviceAt.getTime() >= since),
			subject,
			now
		),
	}
}
