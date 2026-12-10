import { describe, expect, it } from "vitest"
import {
	assessTourCommission,
	assessTourCommissionAdjustment,
	type TourCommissionAssessmentInput,
} from "@/modules/financial/domain/tour-commission-assessment"

function fixture(): TourCommissionAssessmentInput {
	return {
		bookedAt: "2026-12-01T12:00:00Z",
		currency: "USD",
		breakdownComplete: true,
		lines: [
			{ id: "service", kind: "service", amountMinor: 10000, discountMinor: 0 },
			{ id: "tax", kind: "tax", amountMinor: 1000, discountMinor: 0 },
		],
		agreement: {
			id: "synthetic",
			version: 1,
			hash: "a".repeat(64),
			accepted: true,
			rateBps: 100,
			currency: "USD",
			validFrom: "2026-01-01",
			validTo: "2026-12-31",
		},
		performance: { status: "completed", evidenceId: "synthetic-service" },
		collections: [
			{
				id: "capture",
				status: "recorded",
				currency: "USD",
				allocations: [
					{ lineId: "service", amountMinor: 10000 },
					{ lineId: "tax", amountMinor: 1000 },
				],
			},
		],
		refunds: [],
	}
}
function adjust(
	input: TourCommissionAssessmentInput,
	recordedCommissionMinor = 100,
	disputeOpen = false
) {
	return assessTourCommissionAdjustment({
		original: assessTourCommission(fixture()),
		input,
		recordedCommissionMinor,
		disputeOpen,
	})
}
function refund(
	amountMinor: number,
	status: "recorded" | "pending" | "failed" = "recorded",
	lineId = "service"
) {
	return { id: "refund", status, currency: "USD", allocations: [{ lineId, amountMinor }] }
}

describe("step six commission adjustments", () => {
	it.each([2500, 10000])("F6-01 refund %i preserves original and derives credit", (amount) => {
		const input = fixture(),
			original = assessTourCommission(input)
		input.refunds = [refund(amount)]
		const result = adjust(input)
		expect(result).toMatchObject({
			ok: true,
			deltaMinor: -amount / 100,
			creditDueMinor: amount / 100,
			bankVerified: false,
			fiscalInvoiceVerified: false,
		})
		expect(original).toMatchObject({ commissionMinor: 100, baseMinor: 10000 })
	})
	it("F6-01 full refund allows adjustment to zero, not a new accrual", () => {
		const input = fixture()
		input.refunds = [refund(10000)]
		expect(assessTourCommission(input).eligible).toBe(false)
		expect(adjust(input)).toMatchObject({ ok: true, assessment: { commissionMinor: 0 } })
	})
	it.each(["pending", "failed"] as const)(
		"F6-02 %s refund is not completed money movement",
		(status) => {
			const input = fixture()
			input.refunds = [refund(2500, status)]
			expect(adjust(input)).toMatchObject(
				status === "pending"
					? { ok: false, reason: "refund_pending" }
					: { ok: true, deltaMinor: 0, creditDueMinor: 0 }
			)
		}
	)
	it("F6-03 open dispute blocks without changing the assessment", () => {
		expect(adjust(fixture(), 100, true)).toEqual({ ok: false, reason: "dispute_open" })
	})
	it.each([-1, 0.5, Number.NaN])("F6-04 rejects invalid recorded commission %s", (amount) => {
		expect(adjust(fixture(), amount)).toMatchObject({
			ok: false,
			reason: "invalid_recorded_commission",
		})
	})
	it.each(["hash", "version", "rateBps"] as const)("F6-04 rejects changed frozen %s", (key) => {
		const input = fixture()
		if (key === "hash") input.agreement!.hash = "b".repeat(64)
		else input.agreement![key] += 1
		expect(adjust(input)).toMatchObject({ ok: false, reason: "adjustment_contract_mismatch" })
	})
	it.each(["pending", "cancelled", "no_show"] as const)(
		"F6-05 %s requires manual review, no automatic adjustment",
		(status) => {
			const input = fixture()
			input.performance.status = status
			expect(adjust(input)).toMatchObject({ ok: false, reason: "performance_not_accredited" })
		}
	)
	it("F6-02 rejects over-refund", () => {
		const input = fixture()
		input.refunds = [refund(10001)]
		expect(adjust(input)).toMatchObject({ ok: false, reason: "refund_exceeds_collection" })
	})
	it("F6-04 rejects currency mismatch without FX", () => {
		const input = fixture()
		input.refunds = [{ ...refund(1000), currency: "BOB" }]
		expect(adjust(input).ok).toBe(false)
	})
	it("F6-02 absent collection cannot become a zero adjustment", () => {
		const input = fixture()
		input.collections = []
		expect(adjust(input)).toMatchObject({ ok: false, reason: "no_eligible_collected_service" })
	})
	it("F6-01 tax-only refund does not reduce service commission", () => {
		const input = fixture()
		input.refunds = [refund(1000, "recorded", "tax")]
		expect(adjust(input)).toMatchObject({ ok: true, deltaMinor: 0, creditDueMinor: 0 })
	})
	it("F6-06 repeated assessment is pure and preserves all source inputs", () => {
		const input = fixture()
		input.refunds = [refund(2500)]
		const before = structuredClone(input),
			result = adjust(input)
		expect(adjust(input)).toEqual(result)
		expect(input).toEqual(before)
	})
	it("F6-01 unpaid commission reduces outstanding amount, not a refund", () => {
		const input = fixture()
		input.refunds = [refund(2500)]
		expect(adjust(input, 0)).toMatchObject({ ok: true, creditDueMinor: 0, outstandingMinor: 75 })
	})
})
