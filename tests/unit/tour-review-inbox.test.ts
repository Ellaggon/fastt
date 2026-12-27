import { expect, it } from "vitest"
import { tourReviewInbox } from "@/lib/verification/tour-review-inbox"
const file = {
	providerId: "p",
	subjectType: "resource",
	subjectReference: "guide",
	status: "verified",
	expiresAt: new Date("2027-01-01"),
	id: "doc",
	definition: { key: "bo.tour.guide_credential", label: "Credencial" },
}
const at = new Date("2026-12-31T23:30:00-04:00")
it("keeps issuer checks separate from reminders and scopes the queue", () => {
	const tasks = tourReviewInbox(
		"p",
		[
			file,
			file,
			{ ...file, id: "old", status: "superseded" },
			{ ...file, providerId: "other", id: "private" },
			{ ...file, id: "other", definition: null },
		],
		at
	)
	expect(tasks.map((t) => t.id)).toEqual(["doc", "doc"])
	expect(tasks.map((t) => t.requiresReview)).toEqual([true, false])
	expect(tasks[0]?.reason).toContain("emisor")
})
it("flags operator expiry without treating a missing date as suspended", () => {
	const operator = {
		...file,
		definition: { key: "bo.tour.operator_authorization", label: "Autorización" },
	}
	expect(tourReviewInbox("p", [{ ...operator, expiresAt: null }], at)[0]?.reason).toContain(
		"vencimiento"
	)
	expect(tourReviewInbox("p", [operator], new Date("2027-01-02T04:00:00Z"))[0]?.reason).toContain(
		"vencido"
	)
})
