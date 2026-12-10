export type TourCommissionAssessmentInput = {
	bookedAt: string
	currency: string
	breakdownComplete: boolean
	lines: Array<{
		id: string
		kind: "service" | "tax" | "third_party"
		amountMinor: number
		discountMinor: number
	}>
	agreement: null | {
		id: string
		version: number
		hash: string
		accepted: boolean
		rateBps: number
		currency: string
		validFrom: string
		validTo: string
	}
	performance: {
		status: "completed" | "pending" | "checked_in" | "cancelled" | "no_show"
		evidenceId: string | null
	}
	collections: TourCommissionMoneyEvidence[]
	refunds: TourCommissionMoneyEvidence[]
}

export type TourCommissionMoneyEvidence = {
	id: string
	status: "recorded" | "pending" | "failed"
	currency: string
	allocations: Array<{ lineId: string; amountMinor: number }>
}

export type TourCommissionAssessment =
	| { eligible: false; reason: string }
	| {
			eligible: true
			baseMinor: number
			commissionMinor: number
			currency: string
			rateBps: number
			agreementIdentity: string
			evidenceIds: string[]
	  }

/** A review document/reference is not a fiscal invoice or proof of a bank transfer. */
export function reviewTourCommissionCollection(
	assessment: TourCommissionAssessment,
	document: null | {
		reference: string
		agreementIdentity: string
		amountMinor: number
		currency: string
	},
	collections: Array<{
		reference: string
		amountMinor: number
		currency: string
		status: "recorded" | "pending" | "failed"
	}>
) {
	if (!assessment.eligible) return { ok: false as const, reason: assessment.reason }
	if (
		!document?.reference ||
		document.agreementIdentity !== assessment.agreementIdentity ||
		document.amountMinor !== assessment.commissionMinor ||
		document.currency !== assessment.currency
	)
		return { ok: false as const, reason: "commission_document_mismatch" }
	const references = new Map<string, string>()
	let total = 0n
	for (const collection of collections) {
		if (
			!collection.reference ||
			!Number.isSafeInteger(collection.amountMinor) ||
			collection.amountMinor <= 0
		)
			return { ok: false as const, reason: "commission_collection_invalid" }
		const fingerprint = JSON.stringify([
			collection.amountMinor,
			collection.currency,
			collection.status,
		])
		if (references.has(collection.reference)) {
			if (references.get(collection.reference) !== fingerprint)
				return { ok: false as const, reason: "commission_collection_conflict" }
			continue
		}
		references.set(collection.reference, fingerprint)
		if (collection.status !== "recorded") continue
		if (collection.currency !== assessment.currency)
			return { ok: false as const, reason: "commission_collection_currency_mismatch" }
		total += BigInt(collection.amountMinor)
	}
	if (total > BigInt(assessment.commissionMinor))
		return { ok: false as const, reason: "commission_overcollection" }
	return {
		ok: true as const,
		state:
			assessment.commissionMinor === 0
				? "exempt"
				: total === 0n
					? "unrecorded"
					: total < BigInt(assessment.commissionMinor)
						? "partially_recorded"
						: "fully_recorded",
		recordedMinor: Number(total),
		remainingMinor: assessment.commissionMinor - Number(total),
		bankVerified: false as const,
		fiscalInvoiceVerified: false as const,
	}
}

/** Integer minor units; no FX, allocation inference, fiscal issuance or movement of funds. */
export function assessTourCommission(
	input: TourCommissionAssessmentInput,
	options: { allowFullyRefunded?: boolean } = {}
): TourCommissionAssessment {
	const blocked = (reason: string): TourCommissionAssessment => ({ eligible: false, reason })
	const money = (value: number) => Number.isSafeInteger(value) && value >= 0
	const agreement = input.agreement
	if (
		!agreement?.accepted ||
		!agreement.id ||
		!Number.isInteger(agreement.version) ||
		agreement.version < 1 ||
		!/^[a-f0-9]{64}$/.test(agreement.hash)
	)
		return blocked("agreement_missing")
	const dates = [input.bookedAt, agreement.validFrom, agreement.validTo].map((date) =>
		Date.parse(date)
	)
	if (/^\d{4}-\d{2}-\d{2}$/.test(agreement.validTo)) dates[2] += 86_399_999
	if (
		dates.some((date) => !Number.isFinite(date)) ||
		dates[1] > dates[2] ||
		dates[0] < dates[1] ||
		dates[0] > dates[2]
	)
		return blocked("agreement_outside_booking_validity")
	if (!/^[A-Z]{3}$/.test(input.currency) || input.currency !== agreement.currency)
		return blocked("currency_mismatch")
	if (!Number.isInteger(agreement.rateBps) || agreement.rateBps < 0 || agreement.rateBps > 10000)
		return blocked("invalid_rate")
	if (input.performance.status !== "completed" || !input.performance.evidenceId)
		return blocked("performance_not_accredited")
	if (!input.breakdownComplete || !input.lines.length) return blocked("breakdown_incomplete")
	const lines = new Map(input.lines.map((line) => [line.id, line]))
	if (
		lines.size !== input.lines.length ||
		input.lines.some(
			(line) =>
				!line.id ||
				!["service", "tax", "third_party"].includes(line.kind) ||
				!money(line.amountMinor) ||
				!money(line.discountMinor) ||
				line.discountMinor > line.amountMinor
		)
	)
		return blocked("invalid_line")
	const collected = new Map<string, bigint>(),
		refunded = new Map<string, bigint>(),
		evidenceIds: string[] = []
	for (const [events, totals, refund] of [
		[input.collections, collected, false],
		[input.refunds, refunded, true],
	] as const) {
		const identities = new Map<string, string>()
		for (const event of events) {
			const allocations = [...event.allocations].sort((a, b) => a.lineId.localeCompare(b.lineId))
			const fingerprint = JSON.stringify({
				status: event.status,
				currency: event.currency,
				allocations,
			})
			if (!event.id) return blocked("evidence_identity_missing")
			if (identities.has(event.id)) {
				if (identities.get(event.id) !== fingerprint) return blocked("evidence_replay_conflict")
				continue
			}
			identities.set(event.id, fingerprint)
			if (refund && event.status === "pending") return blocked("refund_pending")
			if (event.status !== "recorded") continue
			if (event.currency !== input.currency) return blocked("currency_mismatch")
			const ids = new Set<string>()
			for (const allocation of allocations) {
				if (
					!lines.has(allocation.lineId) ||
					ids.has(allocation.lineId) ||
					!money(allocation.amountMinor)
				)
					return blocked("allocation_invalid")
				ids.add(allocation.lineId)
				totals.set(
					allocation.lineId,
					(totals.get(allocation.lineId) ?? 0n) + BigInt(allocation.amountMinor)
				)
			}
			evidenceIds.push(`${refund ? "refund" : "collection"}:${event.id}`)
		}
	}
	let base = 0n
	for (const line of input.lines) {
		const paid = collected.get(line.id) ?? 0n,
			returned = refunded.get(line.id) ?? 0n
		if (paid > BigInt(line.amountMinor - line.discountMinor))
			return blocked("collection_exceeds_contract")
		if (returned > paid) return blocked("refund_exceeds_collection")
		if (line.kind === "service") base += paid - returned
	}
	const hadServiceCollection = input.lines.some(
		(line) => line.kind === "service" && (collected.get(line.id) ?? 0n) > 0n
	)
	if (base === 0n && (!options.allowFullyRefunded || !hadServiceCollection))
		return blocked("no_eligible_collected_service")
	const commission = (base * BigInt(agreement.rateBps) + 5000n) / 10000n
	if (base > BigInt(Number.MAX_SAFE_INTEGER) || commission > BigInt(Number.MAX_SAFE_INTEGER))
		return blocked("amount_overflow")
	return {
		eligible: true,
		baseMinor: Number(base),
		commissionMinor: Number(commission),
		currency: input.currency,
		rateBps: agreement.rateBps,
		agreementIdentity: `${agreement.id}:v${agreement.version}:${agreement.hash}`,
		evidenceIds: evidenceIds.sort(),
	}
}

/** Reassessment only: preserves the original; a credit is not an executed transfer. */
export function assessTourCommissionAdjustment(params: {
	original: TourCommissionAssessment
	input: TourCommissionAssessmentInput
	recordedCommissionMinor: number
	disputeOpen: boolean
}) {
	const blocked = (reason: string) => ({ ok: false as const, reason })
	if (params.disputeOpen) return blocked("dispute_open")
	if (!params.original.eligible) return blocked("original_assessment_missing")
	if (!Number.isSafeInteger(params.recordedCommissionMinor) || params.recordedCommissionMinor < 0)
		return blocked("invalid_recorded_commission")
	const next = assessTourCommission(params.input, { allowFullyRefunded: true })
	if (!next.eligible) return blocked(next.reason)
	if (
		next.agreementIdentity !== params.original.agreementIdentity ||
		next.currency !== params.original.currency ||
		next.rateBps !== params.original.rateBps
	)
		return blocked("adjustment_contract_mismatch")
	return {
		ok: true as const,
		assessment: next,
		deltaMinor: next.commissionMinor - params.original.commissionMinor,
		creditDueMinor: Math.max(0, params.recordedCommissionMinor - next.commissionMinor),
		outstandingMinor: Math.max(0, next.commissionMinor - params.recordedCommissionMinor),
		bankVerified: false as const,
		fiscalInvoiceVerified: false as const,
	}
}
