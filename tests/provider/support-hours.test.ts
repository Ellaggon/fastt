import { describe, expect, it } from "vitest"
import { isSupportOpen } from "@/lib/support-hours"

describe("Bolivia support window", () => {
	it.each([
		["2026-12-07T11:59:59Z", false],
		["2026-12-07T12:00:00Z", true],
		["2026-12-07T21:59:59Z", true],
		["2026-12-07T22:00:00Z", false],
		["2026-12-11T21:00:00Z", true],
		["2026-12-12T16:00:00Z", false],
		["2026-12-13T16:00:00Z", false],
		["2026-07-06T12:00:00Z", true],
	])("evaluates %s in Bolivia independently of host timezone", (date, expected) => {
		expect(isSupportOpen(new Date(date))).toBe(expected)
	})
	it("rejects invalid dates", () => {
		expect(isSupportOpen(new Date("invalid"))).toBe(false)
	})
})
