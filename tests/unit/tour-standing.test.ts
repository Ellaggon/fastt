import { expect, it } from "vitest"
import { guideEvidenceWithStanding, type Standing } from "@/lib/verification/tour-standing"

const now = new Date("2026-12-28T12:00:00Z")
const reinstated: Standing = {
	status: "active",
	sourceKind: "reinstatement_decision",
	issuer: "Emisor sintético",
	sourceRef: "Ensayo 1",
	checkedAt: "2026-12-28T11:00:00Z",
	periodStart: "2026-12-01",
	periodEnd: "2026-12-31",
	reviewDueAt: "2026-12-29T12:00:00Z",
}

it.each([
	["suspended", "verified", "pending"],
	["active", "pending", "pending"],
	["active", "verified", "verified"],
] as const)("evaluates %s standing with %s evidence", (status, evidenceStatus, expected) => {
	expect(
		guideEvidenceWithStanding({ status: evidenceStatus }, { ...reinstated, status }, now).status
	).toBe(expected)
})
