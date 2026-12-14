import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { calculateCancellationPenalty } from "../../src/modules/policies/domain/cancellation/cancellationEngine"

describe("cancellation editor departure boundary", () => {
	it.each([0, 6, 24])("preserves an explicit %i hour boundary", (hours) => {
		const source = readFileSync("src/components/policy/PolicyAssignmentFlow.astro", "utf8")
		const start = source.indexOf("function numberValue(")
		const end = source.indexOf("function draftRules(", start)
		const tiers = runInNewContext(`${source.slice(start, end)}; draftCancellationTiers()`, {
			cancellationFreeDaysInput: { value: "1" },
			cancellationFreeHoursInput: { value: String(hours) },
			cancellationPenaltyInput: { value: "0" },
		})
		expect(tiers[0].hoursBeforeDeparture).toBe(hours)
		expect(tiers[0].penaltyAmount).toBe(0)
	})

	it.each([-1, 0, 1])(
		"keeps the synthetic tariff penalty at zero at departure offset %i",
		(offset) => {
			const departure = new Date("2030-01-01T13:00:00Z")
			const cancellation = new Date(departure.getTime() + offset * 1000)
			expect(
				calculateCancellationPenalty(
					[
						{
							daysBeforeArrival: 0,
							hoursBeforeDeparture: 0,
							penaltyType: "percentage",
							penaltyAmount: 0,
						},
					],
					departure,
					cancellation,
					100
				)
			).toBe(0)
		}
	)

	it("preserves zero percent in the no-show editor payload", () => {
		const source = readFileSync("src/components/policy/PolicyAssignmentFlow.astro", "utf8")
		const numberStart = source.indexOf("function numberValue(")
		const numberEnd = source.indexOf("function draftCancellationTiers(", numberStart)
		const start = source.indexOf("function draftRules(")
		const end = source.indexOf("function draftDescription(", start)
		const rules = runInNewContext(
			`${source.slice(numberStart, numberEnd)}; ${source.slice(start, end)}; draftRules("NoShow")`,
			{
				noShowPenaltyTypeInput: { value: "percentage" },
				noShowPenaltyAmountInput: { value: "0" },
				isTourEditor: true,
			}
		)
		expect(rules).toEqual({ penaltyType: "percentage", penaltyAmount: 0 })
	})
})
