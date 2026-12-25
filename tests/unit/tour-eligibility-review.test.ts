import { expect, it } from "vitest"
import {
	tourEligibilityExceptions,
	type TourReviewTarget,
} from "@/lib/verification/tour-eligibility-review"
const now = new Date("2026-12-01T12:00:00Z")
const service = { endsAt: new Date("2026-12-21T02:00:00Z"), timeZone: "America/La_Paz" }
const ids = { providerId: "p", subjectId: "g", requirementId: "guide-v2" }
const check = {
	...ids,
	documentId: "d",
	sourceRef: "issuer",
	status: "active" as const,
	checkedAt: now,
	reviewDueAt: new Date("2027-05-01"),
}
const document = { id: "d", status: "verified", expiresAt: new Date("2027-03-01") }
const row = { ...ids, document, check }
const run = (patch: Partial<TourReviewTarget>) =>
	tourEligibilityExceptions([{ ...row, ...patch }], now, service)
it("checks every assignment and deduplicates repeated warnings", () => {
	const substitute = { ...row, subjectId: "g2" }
	expect(tourEligibilityExceptions([row, substitute, substitute], now, service)).toMatchObject([
		{ reason: "confirmation_needed", requiresReview: true },
	])
	expect(run({})).toEqual([])
})
it("requires issuer evidence even if the date is valid", () => {
	expect(run({ check: null })[0]?.reason).toBe("confirmation_needed")
	expect(run({ check: { ...check, status: "suspended" } })[0]?.reason).toBe("suspended")
	expect(run({ check: { ...check, reviewDueAt: null } })[0]?.reason).toBe("review_due")
	expect(run({ check: { ...check, reviewDueAt: new Date("2026-12-13") } })[0]?.reason).toBe(
		"review_due"
	)
	expect(run({ document: { ...document, id: "replacement" } })[0]?.reason).toBe(
		"confirmation_needed"
	)
})
it("keeps civil expiry inclusive and separates reminders from exceptions", () => {
	expect(run({ document: null })[0]?.reason).toBe("missing")
	expect(run({ document: { ...document, expiresAt: null } })[0]?.reason).toBe("expiry_unknown")
	expect(run({ document: { ...document, expiresAt: new Date("2026-11-30") } })[0]?.reason).toBe(
		"expired"
	)
	expect(run({ document: { ...document, expiresAt: new Date("2026-12-19") } })[0]?.reason).toBe(
		"expires_before_service"
	)
	expect(run({ document: { ...document, expiresAt: new Date("2026-12-20") } })).toMatchObject([
		{ reason: "renew_soon", requiresReview: false },
	])
})
it("rejects empty selections and invalid instants", () => {
	expect(() => tourEligibilityExceptions([], now, service)).toThrow("missing_review_targets")
	expect(() =>
		tourEligibilityExceptions([row], now, { ...service, endsAt: new Date(NaN) })
	).toThrow("invalid_service_date")
})

it("uses local calendar days for documents and absolute instants for issuer deadlines", () => {
	expect(run({ check: { ...check, reviewDueAt: service.endsAt } })[0]?.reason).toBe("review_due")
	expect(run({ check: { ...check, reviewDueAt: new Date(+service.endsAt + 1) } })).toEqual([])
})
