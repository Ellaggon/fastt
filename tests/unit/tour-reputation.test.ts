import { expect, it } from "vitest"
import { tourReputation, type TourOutcome } from "@/modules/catalog/domain/tour-reputation"
import { tourPerformance } from "@/shared/domain/tour-performance"

const now = new Date("2026-12-20T12:00:00Z")
const provider = { role: "provider", id: "p" } as const
const row: TourOutcome = {
	bookingId: "b",
	providerId: "p",
	guideIds: ["g"],
	departureId: "s",
	serviceAt: now,
	booking: { status: "confirmed", checkedInAt: now, checkedOutAt: now, noShowAt: null },
	report: { reference: "e", independentlyVerified: true },
	disputed: false,
	failure: null,
}
const missed = {
	...row,
	booking: { ...row.booking, noShowAt: now },
	failure: { actor: provider, decisionRef: "resolved" },
}
it("counts reservations separately from departures and excludes neutral events", () => {
	const rows = Array.from({ length: 103 }, (_, i) => ({
		...(i < 98 ? row : missed),
		bookingId: String(i),
		failure: i >= 100 ? null : i >= 98 ? missed.failure : null,
	}))
	expect(tourReputation(rows, provider, now).history).toEqual({
		completed: 98,
		failure: 2,
		pending: 0,
		excluded: 3,
		departures: 1,
		denominator: 100,
		completionPercent: 98,
	})
})
it("does not transfer liability or credit to another guide", () => {
	expect(
		tourReputation([missed], { role: "guide", id: "g" }, now).history.completionPercent
	).toBeNull()
	expect(tourReputation([row], { role: "guide", id: "former" }, now).history.denominator).toBe(0)
	expect(tourReputation([missed], provider, now).history.completionPercent).toBe(0)
})
it("does not score disputed, unilateral or incomplete service; recalculates on resolution", () => {
	for (const change of [
		{ disputed: true },
		{ report: { reference: "e", independentlyVerified: false } },
		{ booking: { ...row.booking, checkedOutAt: null } },
		{ report: null },
	]) {
		expect(tourReputation([{ ...row, ...change }], provider, now).history.pending).toBe(1)
	}
	expect(tourReputation([row], provider, now).history.completionPercent).toBe(100)
	expect(() => tourReputation([row, row], provider, now)).toThrow("duplicate_booking_snapshot")
})
it("separates rolling history and excludes future services", () => {
	const past = { ...row, serviceAt: new Date(now.getTime() - 91 * 86400000) }
	const result = tourReputation(
		[past, { ...missed, bookingId: "f", serviceAt: new Date(+now + 1) }],
		provider,
		now
	)
	expect(result.history.denominator).toBe(1)
	expect(result.last90Days.completionPercent).toBeNull()
})
it("preserves financial rehearsal precedence", () => {
	expect(tourPerformance({ ...missed.booking, status: "cancelled" }, row.report).status).toBe(
		"cancelled"
	)
	expect(tourPerformance(row.booking, null).status).toBe("checked_in")
	expect(tourPerformance({ ...row.booking, checkedInAt: null }, null).status).toBe("pending")
	expect(tourPerformance(row.booking, row.report)).toEqual({ status: "completed", evidenceId: "e" })
})
it("accepts corroborated statements without writing checkout and rejects future statements", () => {
	const declaration = {
		...row,
		booking: { ...row.booking, checkedOutAt: null },
		report: { reference: "e", independentlyVerified: true, reportedAt: now },
	}
	expect(tourReputation([declaration], provider, now).history.completed).toBe(1)
	expect(
		tourReputation(
			[{ ...declaration, report: { ...declaration.report, reportedAt: new Date(+now + 1) } }],
			provider,
			now
		).history.pending
	).toBe(1)
	expect(declaration.booking.checkedOutAt).toBeNull()
})
it("keeps neutral resolutions out of the denominator and attributes a failure only to its provider", () => {
	expect(
		tourReputation([{ ...row, resolution: "excluded" }], provider, now).history.denominator
	).toBe(0)
	const failure = { ...row, resolution: "provider_failure" as const, failure: missed.failure }
	expect(tourReputation([failure], { role: "guide", id: "g" }, now).history.denominator).toBe(0)
	expect(
		tourReputation([{ ...row, resolution: "completed" }], provider, now).history.completed
	).toBe(1)
})
