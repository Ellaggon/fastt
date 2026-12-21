import { describe, expect, it } from "vitest"
import {
	assessTourCommission,
	reviewTourCommissionCollection,
	type TourCommissionAssessmentInput as Input,
} from "@/modules/financial/domain/tour-commission-assessment"

function fixture(): Input {
	return {
		bookedAt: "2026-12-10",
		currency: "USD",
		breakdownComplete: true,
		lines: [{ id: "service", kind: "service", amountMinor: 10000, discountMinor: 0 }],
		agreement: {
			id: "synthetic-one-percent",
			version: 1,
			hash: "a".repeat(64),
			accepted: true,
			rateBps: 100,
			currency: "USD",
			validFrom: "2026-01-01",
			validTo: "2026-12-31",
		},
		performance: { status: "completed", evidenceId: "synthetic-service-report" },
		collections: [
			{
				id: "receipt",
				status: "recorded",
				currency: "USD",
				allocations: [{ lineId: "service", amountMinor: 10000 }],
			},
		],
		refunds: [],
	}
}

describe("one percent tour commission, synthetic decision coverage", () => {
	it("assesses 0.80 BOB for the 80 BOB La Paz fixture under its accepted agreement", () => {
		const input = fixture()
		input.currency = "BOB"
		input.agreement!.currency = "BOB"
		input.lines[0].amountMinor = 8000
		input.collections[0].currency = "BOB"
		input.collections[0].allocations[0].amountMinor = 8000
		expect(assessTourCommission(input)).toMatchObject({
			eligible: true,
			baseMinor: 8000,
			commissionMinor: 80,
		})
	})

	it.each(["2026-12-31T23:59:59.999Z", "2027-01-01T00:00:00.000Z"])(
		"F5-05 date-only validity boundary %s",
		(bookedAt) => {
			const input = fixture()
			input.bookedAt = bookedAt
			expect(assessTourCommission(input).eligible).toBe(bookedAt.startsWith("2026"))
		}
	)
	it.each([
		[0, "unrecorded"],
		[50, "partially_recorded"],
		[100, "fully_recorded"],
	] as const)(
		"F5-08 records %i of commission without claiming bank or fiscal verification",
		(amount, state) => {
			const assessed = assessTourCommission(fixture())
			if (!assessed.eligible) throw Error(assessed.reason)
			const document = {
				reference: "SYNTHETIC-NOT-FISCAL",
				agreementIdentity: assessed.agreementIdentity,
				amountMinor: 100,
				currency: "USD",
			}
			expect(
				reviewTourCommissionCollection(
					assessed,
					document,
					amount
						? [
								{
									reference: "SYNTHETIC-NOT-BANK",
									amountMinor: amount,
									currency: "USD",
									status: "recorded",
								},
							]
						: []
				)
			).toMatchObject({
				ok: true,
				state,
				recordedMinor: amount,
				bankVerified: false,
				fiscalInvoiceVerified: false,
			})
		}
	)
	it.each(["pending", "failed"] as const)(
		"F5-08 %s commission evidence is not collected",
		(status) => {
			const assessed = assessTourCommission(fixture())
			if (!assessed.eligible) throw Error(assessed.reason)
			expect(
				reviewTourCommissionCollection(
					assessed,
					{
						reference: "doc",
						agreementIdentity: assessed.agreementIdentity,
						amountMinor: 100,
						currency: "USD",
					},
					[{ reference: "receipt", amountMinor: 100, currency: "USD", status }]
				)
			).toMatchObject({ ok: true, state: "unrecorded" })
		}
	)
	it.each([
		["BOB", 100, "commission_collection_currency_mismatch"],
		["USD", 101, "commission_overcollection"],
	] as const)("F5-08 rejects %s/%i receipt", (currency, amountMinor, reason) => {
		const assessed = assessTourCommission(fixture())
		if (!assessed.eligible) throw Error(assessed.reason)
		expect(
			reviewTourCommissionCollection(
				assessed,
				{
					reference: "doc",
					agreementIdentity: assessed.agreementIdentity,
					amountMinor: 100,
					currency: "USD",
				},
				[{ reference: "receipt", amountMinor, currency, status: "recorded" }]
			)
		).toEqual({ ok: false, reason })
	})
	it("F5-08 rejects missing or unrelated document", () => {
		const assessed = assessTourCommission(fixture())
		if (!assessed.eligible) throw Error(assessed.reason)
		expect(reviewTourCommissionCollection(assessed, null, [])).toEqual({
			ok: false,
			reason: "commission_document_mismatch",
		})
		expect(
			reviewTourCommissionCollection(
				assessed,
				{ reference: "doc", agreementIdentity: "other", amountMinor: 100, currency: "USD" },
				[]
			)
		).toEqual({ ok: false, reason: "commission_document_mismatch" })
	})
	it("F5-08 deduplicates identical receipts and rejects changed references", () => {
		const assessed = assessTourCommission(fixture())
		if (!assessed.eligible) throw Error(assessed.reason)
		const document = {
			reference: "doc",
			agreementIdentity: assessed.agreementIdentity,
			amountMinor: 100,
			currency: "USD",
		}
		const payment = {
			reference: "receipt",
			amountMinor: 50,
			currency: "USD",
			status: "recorded" as const,
		}
		expect(
			reviewTourCommissionCollection(assessed, document, [payment, { ...payment }])
		).toMatchObject({ ok: true, recordedMinor: 50 })
		expect(
			reviewTourCommissionCollection(assessed, document, [payment, { ...payment, amountMinor: 51 }])
		).toEqual({ ok: false, reason: "commission_collection_conflict" })
	})
	it.each([
		[10000, 100],
		[5000, 50],
		[1, 0],
		[49, 0],
		[50, 1],
		[150, 2],
	])("F5-01/F5-06 collected %i minor units yields %i", (paid, commission) => {
		const input = fixture()
		input.collections[0].allocations[0].amountMinor = paid
		expect(assessTourCommission(input)).toMatchObject({
			eligible: true,
			baseMinor: paid,
			commissionMinor: commission,
		})
	})
	it.each(["pending", "failed", "absent"])("F5-01 no accrual for %s collection", (state) => {
		const input = fixture()
		if (state === "absent") input.collections = []
		else input.collections[0].status = state as "pending" | "failed"
		expect(assessTourCommission(input)).toEqual({
			eligible: false,
			reason: "no_eligible_collected_service",
		})
	})
	it("F5-02 excludes tax and third parties and applies discount once", () => {
		const input = fixture()
		input.lines[0].discountMinor = 1000
		input.lines.push(
			{ id: "tax", kind: "tax", amountMinor: 2000, discountMinor: 0 },
			{ id: "transport", kind: "third_party", amountMinor: 3000, discountMinor: 0 },
			{ id: "own-extra", kind: "service", amountMinor: 2000, discountMinor: 0 }
		)
		input.collections[0].allocations = input.lines.map((line) => ({
			lineId: line.id,
			amountMinor: line.amountMinor - line.discountMinor,
		}))
		expect(assessTourCommission(input)).toMatchObject({
			eligible: true,
			baseMinor: 11000,
			commissionMinor: 110,
		})
	})
	it.each([2500, 10000])("F5-03 refund %i reduces only eligible collected service", (amount) => {
		const input = fixture()
		input.refunds = [
			{
				id: "refund",
				status: "recorded",
				currency: "USD",
				allocations: [{ lineId: "service", amountMinor: amount }],
			},
		]
		expect(assessTourCommission(input)).toMatchObject(
			amount === 10000
				? { eligible: false, reason: "no_eligible_collected_service" }
				: { eligible: true, baseMinor: 7500, commissionMinor: 75 }
		)
	})
	it.each(["pending", "checked_in", "cancelled", "no_show"])(
		"F5-04 %s is not completed service",
		(status) => {
			const input = fixture()
			input.performance.status = status as Input["performance"]["status"]
			expect(assessTourCommission(input)).toEqual({
				eligible: false,
				reason: "performance_not_accredited",
			})
		}
	)
	it.each([
		[
			"missing agreement",
			"agreement_missing",
			(v: Input) => {
				v.agreement = null
			},
		],
		[
			"unaccepted agreement",
			"agreement_missing",
			(v: Input) => {
				v.agreement!.accepted = false
			},
		],
		[
			"expired at booking",
			"agreement_outside_booking_validity",
			(v: Input) => {
				v.agreement!.validTo = "2026-01-01"
			},
		],
		[
			"not started at booking",
			"agreement_outside_booking_validity",
			(v: Input) => {
				v.agreement!.validFrom = "2027-01-01"
			},
		],
		[
			"no performance evidence",
			"performance_not_accredited",
			(v: Input) => {
				v.performance.evidenceId = null
			},
		],
		[
			"unknown breakdown",
			"breakdown_incomplete",
			(v: Input) => {
				v.breakdownComplete = false
			},
		],
		[
			"receipt currency",
			"currency_mismatch",
			(v: Input) => {
				v.collections[0].currency = "BOB"
			},
		],
		[
			"agreement currency",
			"currency_mismatch",
			(v: Input) => {
				v.agreement!.currency = "BOB"
			},
		],
		[
			"pending refund",
			"refund_pending",
			(v: Input) => {
				v.refunds = [{ ...v.collections[0], status: "pending" }]
			},
		],
		[
			"overcollection",
			"collection_exceeds_contract",
			(v: Input) => {
				v.collections[0].allocations[0].amountMinor++
			},
		],
		[
			"unknown allocation",
			"allocation_invalid",
			(v: Input) => {
				v.collections[0].allocations[0].lineId = "unknown"
			},
		],
		[
			"fractional minor units",
			"allocation_invalid",
			(v: Input) => {
				v.collections[0].allocations[0].amountMinor = 1.5
			},
		],
	] as const)("F5 negative: %s", (_label, reason, change) => {
		const input = fixture()
		change(input)
		expect(assessTourCommission(input)).toEqual({ eligible: false, reason })
	})
	it("F5-05 explicit exemption is distinct from absent agreement", () => {
		const input = fixture()
		input.agreement!.rateBps = 0
		expect(assessTourCommission(input)).toMatchObject({
			eligible: true,
			baseMinor: 10000,
			commissionMinor: 0,
		})
	})
	it("F5-07 exact receipt replay counts once; conflicting replay blocks", () => {
		const input = fixture()
		input.collections.push(structuredClone(input.collections[0]))
		expect(assessTourCommission(input)).toMatchObject({ eligible: true, commissionMinor: 100 })
		input.collections[1].allocations[0].amountMinor--
		expect(assessTourCommission(input)).toEqual({
			eligible: false,
			reason: "evidence_replay_conflict",
		})
	})
	it("F5-03 tax refunds do not reduce service twice; failed refunds do not reduce it", () => {
		const input = fixture()
		input.lines.push({ id: "tax", kind: "tax", amountMinor: 2000, discountMinor: 0 })
		input.collections[0].allocations.push({ lineId: "tax", amountMinor: 2000 })
		input.refunds = [
			{
				id: "tax-return",
				currency: "USD",
				status: "recorded",
				allocations: [{ lineId: "tax", amountMinor: 2000 }],
			},
			{
				id: "failed-return",
				currency: "USD",
				status: "failed",
				allocations: [{ lineId: "service", amountMinor: 10000 }],
			},
		]
		expect(assessTourCommission(input)).toMatchObject({ eligible: true, commissionMinor: 100 })
	})
	it("F5-03 over-refund blocks; later service refund creates a different assessment without mutating prior evidence", () => {
		const input = fixture(),
			original = assessTourCommission(input)
		input.refunds = [
			{
				id: "return",
				currency: "USD",
				status: "recorded",
				allocations: [{ lineId: "service", amountMinor: 10001 }],
			},
		]
		expect(assessTourCommission(input)).toEqual({
			eligible: false,
			reason: "refund_exceeds_collection",
		})
		input.refunds[0].allocations[0].amountMinor = 2500
		expect(assessTourCommission(input)).toMatchObject({ eligible: true, commissionMinor: 75 })
		expect(original).toMatchObject({ eligible: true, commissionMinor: 100 })
	})
	it("F5-05 assesses the frozen agreement at booking time, not its present expiry or a new offer", () => {
		const input = fixture()
		input.agreement!.validTo = "2026-12-10"
		const original = assessTourCommission(input)
		expect(original).toMatchObject({ eligible: true, commissionMinor: 100 })
		const replacement = structuredClone(input)
		replacement.agreement!.rateBps = 200
		expect(assessTourCommission(replacement)).toMatchObject({
			eligible: true,
			commissionMinor: 200,
		})
		expect(assessTourCommission(input)).toEqual(original)
	})
	it("F5-02 invalid/duplicate lines and duplicate allocations fail closed", () => {
		const input = fixture()
		input.lines.push({ ...input.lines[0] })
		expect(assessTourCommission(input)).toEqual({ eligible: false, reason: "invalid_line" })
		input.lines.pop()
		input.collections[0].allocations.push({ ...input.collections[0].allocations[0] })
		expect(assessTourCommission(input)).toEqual({ eligible: false, reason: "allocation_invalid" })
	})
})
