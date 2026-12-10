import { createHash } from "node:crypto"
import { z } from "zod"
import {
	and,
	Booking,
	BookingLineItem,
	BookingTaxFee,
	db,
	eq,
	PaymentTransaction,
	FinancialSettlementRecord,
	Product,
	RatePlan,
	ReconciliationMatch,
	Variant,
} from "@/shared/infrastructure/db/compat"
import { ProviderCommercialAgreement } from "@/shared/infrastructure/db/schema/tables"
import {
	assessTourCommission,
	assessTourCommissionAdjustment,
	reviewTourCommissionCollection,
	buildFinancialReconciliationMatch,
	type TourCommissionAssessmentInput,
} from "@/modules/financial/public"

const minor = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
export const tourFinanceRehearsalCommand = z.discriminatedUnion("action", [
	z
		.object({
			action: z.literal("complete_service"),
			bookingId: z.string().uuid(),
			evidenceReference: z.string().trim().min(3).max(160),
		})
		.strict(),
	z
		.object({
			action: z.enum(["assess", "adjust"]),
			bookingId: z.string().uuid(),
			adjustmentReference: z.string().trim().min(3).max(160).optional(),
			expectedSourceFingerprint: z
				.string()
				.regex(/^[a-f0-9]{64}$/)
				.optional(),
			parts: z
				.array(
					z.object({
						id: z.string().min(1),
						bookingLineItemId: z.string().min(1),
						kind: z.enum(["service", "tax", "third_party"]),
						amountMinor: minor,
						discountMinor: minor,
					})
				)
				.min(1)
				.max(100),
			allocations: z
				.array(
					z.object({
						transactionId: z.string().min(1),
						allocations: z
							.array(z.object({ lineId: z.string().min(1), amountMinor: minor }))
							.min(1)
							.max(100),
					})
				)
				.max(100),
		})
		.strict(),
	z.object({ action: z.literal("document"), bookingId: z.string().uuid() }).strict(),
	z
		.object({
			action: z.literal("open_dispute"),
			bookingId: z.string().uuid(),
			reference: z.string().trim().min(3).max(160),
			reason: z.string().trim().min(3).max(1000),
		})
		.strict(),
	z
		.object({
			action: z.literal("resolve_dispute"),
			bookingId: z.string().uuid(),
			reference: z.string().trim().min(3).max(160),
			decision: z.enum(["upheld", "dismissed"]),
			note: z.string().trim().min(3).max(1000),
		})
		.strict(),
	z
		.object({
			action: z.literal("record_collection"),
			bookingId: z.string().uuid(),
			reference: z.string().trim().min(3).max(160),
			amountMinor: minor.refine((value) => value > 0),
			currency: z.string().regex(/^[A-Z]{3}$/),
		})
		.strict(),
])

const digest = (value: unknown) =>
	createHash("sha256")
		.update(
			JSON.stringify(value, (_key, item) =>
				item && typeof item === "object" && !Array.isArray(item)
					? Object.fromEntries(
							Object.keys(item)
								.sort()
								.map((key) => [key, item[key]])
						)
					: item
			)
		)
		.digest("hex")
const cents = (value: unknown) => {
	const number = Number(value),
		result = Math.round(number * 100)
	if (
		!Number.isFinite(number) ||
		number < 0 ||
		!Number.isSafeInteger(result) ||
		Math.abs(number * 100 - result) > 0.000001
	)
		throw Error("MONEY_PRECISION_UNSUPPORTED")
	return result
}

/** Non-accounting rehearsal state. Never enabled for an operational database or remote HTTP host. */
export function tourFinanceRehearsalEnabled(request: Request) {
	if (
		process.env.FASTT_TOUR_FINANCE_REHEARSAL_ENABLED !== "true" ||
		process.env.FASTT_DATA_ENV !== "test"
	)
		return false
	try {
		return (
			["localhost", "127.0.0.1", "[::1]"].includes(new URL(request.url).hostname) &&
			["localhost", "127.0.0.1", "[::1]"].includes(
				new URL(process.env.FASTT_TEST_DATABASE_URL ?? "").hostname
			)
		)
	} catch {
		return false
	}
}

export async function runTourFinanceRehearsal(
	command: z.infer<typeof tourFinanceRehearsalCommand>,
	actor: { providerId: string; userId: string }
) {
	return db.transaction(async (tx) => {
		const [booking] = await tx
			.select()
			.from(Booking)
			.where(and(eq(Booking.id, command.bookingId), eq(Booking.providerId, actor.providerId)))
			.for("update")
		if (!booking) throw Error("NOT_FOUND")
		const [product] = await tx
			.select({ type: Product.productType })
			.from(RatePlan)
			.innerJoin(Variant, eq(Variant.id, RatePlan.variantId))
			.innerJoin(Product, eq(Product.id, Variant.productId))
			.where(eq(RatePlan.id, booking.ratePlanId))
		if (product?.type !== "Tour") throw Error("NOT_FOUND")
		const audit = (booking.lifecycleAuditJson ?? {}) as Record<string, any>
		const state = structuredClone(audit.tourCommissionRehearsal ?? { version: 1, collections: [] })
		if (command.action === "open_dispute" || command.action === "resolve_dispute") {
			state.disputes ??= []
			const dispute = state.disputes.find((item: any) => item.reference === command.reference)
			if (command.action === "open_dispute") {
				if (dispute && dispute.reason !== command.reason) throw Error("DISPUTE_REPLAY_CONFLICT")
				if (!dispute)
					state.disputes.push({
						reference: command.reference,
						reason: command.reason,
						status: "open",
						openedBy: actor.userId,
						openedAt: new Date().toISOString(),
					})
			} else {
				if (!dispute) throw Error("DISPUTE_NOT_FOUND")
				if (
					dispute.status !== "open" &&
					(dispute.status !== command.decision || dispute.resolutionNote !== command.note)
				)
					throw Error("DISPUTE_RESOLUTION_CONFLICT")
				if (dispute.status === "open")
					Object.assign(dispute, {
						status: command.decision,
						resolutionNote: command.note,
						resolvedBy: actor.userId,
						resolvedAt: new Date().toISOString(),
						financialEffect: "none-review-only",
					})
			}
		} else if (command.action === "complete_service") {
			if (
				booking.status !== "confirmed" ||
				!booking.checkedInAt ||
				booking.noShowAt ||
				new Date(`${booking.checkOutDate}T00:00:00Z`).getTime() > Date.now()
			)
				throw Error("PERFORMANCE_NOT_ELIGIBLE")
			if (state.performance && state.performance.reference !== command.evidenceReference)
				throw Error("PERFORMANCE_REPLAY_CONFLICT")
			state.performance ??= {
				reference: command.evidenceReference,
				reportedBy: actor.userId,
				reportedAt: new Date().toISOString(),
				independentlyVerified: false,
			}
			await tx
				.update(Booking)
				.set({
					checkedOutAt: booking.checkedOutAt ?? new Date(),
					checkedOutBy: booking.checkedOutBy ?? actor.userId,
					operationalStatus: "checked_out",
				})
				.where(eq(Booking.id, booking.id))
		} else {
			if (state.disputes?.some((item: any) => item.status === "open")) throw Error("DISPUTE_OPEN")
			const lines = await tx
				.select()
				.from(BookingLineItem)
				.where(eq(BookingLineItem.bookingId, booking.id))
				.orderBy(BookingLineItem.id)
			const payments = await tx
				.select()
				.from(PaymentTransaction)
				.where(
					and(
						eq(PaymentTransaction.bookingId, booking.id),
						eq(PaymentTransaction.providerId, actor.providerId)
					)
				)
				.orderBy(PaymentTransaction.id)
			const settlements = await tx
				.select()
				.from(FinancialSettlementRecord)
				.where(
					and(
						eq(FinancialSettlementRecord.bookingId, booking.id),
						eq(FinancialSettlementRecord.providerId, actor.providerId)
					)
				)
				.orderBy(FinancialSettlementRecord.id)
			const tax = await tx
				.select()
				.from(BookingTaxFee)
				.where(eq(BookingTaxFee.bookingId, booking.id))
				.orderBy(BookingTaxFee.id)
			const [review] = await tx
				.select()
				.from(ReconciliationMatch)
				.where(
					and(
						eq(ReconciliationMatch.bookingId, booking.id),
						eq(ReconciliationMatch.providerId, actor.providerId)
					)
				)
			const frozen = (lines[0]?.pricingBreakdownJson as any)?.commercialAgreement
			const [agreement] = frozen?.id
				? await tx
						.select()
						.from(ProviderCommercialAgreement)
						.where(
							and(
								eq(ProviderCommercialAgreement.id, frozen.id),
								eq(ProviderCommercialAgreement.providerId, actor.providerId)
							)
						)
				: []
			const source = {
				booking: {
					status: booking.status,
					currency: booking.currency,
					totalAmount: booking.totalAmount,
					checkedOutAt: booking.checkedOutAt,
					checkedOutBy: booking.checkedOutBy,
				},
				lines,
				payments,
				settlements,
				tax,
				performance: state.performance,
				agreement,
				reconciliationReview: review ?? null,
			}
			const sourceFingerprint = digest(source)
			if (command.action === "assess" || command.action === "adjust") {
				if (
					command.action === "assess" &&
					(state.document || state.collections.length || state.adjustments?.length)
				)
					throw Error("ASSESSMENT_ALREADY_DOCUMENTED")
				const parts = command.parts
				if (
					new Set(parts.map((part) => part.id)).size !== parts.length ||
					parts.some((part) => !lines.some((line) => line.id === part.bookingLineItemId))
				)
					throw Error("BREAKDOWN_INVALID")
				for (const line of lines) {
					const own = parts.filter((part) => part.bookingLineItemId === line.id)
					if (
						own.reduce((sum, part) => sum + part.amountMinor - part.discountMinor, 0) !==
							cents(line.totalAmount) ||
						own
							.filter((part) => part.kind === "tax")
							.reduce((sum, part) => sum + part.amountMinor - part.discountMinor, 0) !==
							cents(line.taxAmount)
					)
						throw Error("BREAKDOWN_CONTRACT_MISMATCH")
					const item = (line.pricingBreakdownJson as any)?.commercialAgreement
					if (
						!item ||
						item.id !== frozen.id ||
						item.termsHash !== frozen.termsHash ||
						item.version !== frozen.version
					)
						throw Error("AGREEMENT_MISMATCH")
				}
				const meaningful = payments.filter((payment) =>
					["capture", "refund"].includes(payment.type)
				)
				if (
					new Set(command.allocations.map((item) => item.transactionId)).size !==
						command.allocations.length ||
					command.allocations.length !== meaningful.length ||
					command.allocations.some(
						(item) => !meaningful.some((payment) => payment.id === item.transactionId)
					)
				)
					throw Error("ALLOCATION_SOURCE_MISMATCH")
				const moneyEvidence = (type: string) =>
					meaningful
						.filter((payment) => payment.type === type)
						.map((payment) => {
							const allocation = command.allocations.find(
								(item) => item.transactionId === payment.id
							)!
							if (
								allocation.allocations.reduce((sum, part) => sum + part.amountMinor, 0) !==
								cents(payment.amount)
							)
								throw Error("ALLOCATION_AMOUNT_MISMATCH")
							return {
								id: payment.id,
								status:
									payment.status === "recorded"
										? ("recorded" as const)
										: payment.status === "failed"
											? ("failed" as const)
											: ("pending" as const),
								currency: payment.currency,
								allocations: allocation.allocations,
							}
						})
				const input: TourCommissionAssessmentInput = {
					bookedAt: new Date(booking.confirmedAt ?? booking.bookingDate).toISOString(),
					currency: booking.currency,
					breakdownComplete: true,
					lines: parts,
					agreement:
						agreement &&
						agreement.status === "accepted" &&
						agreement.acceptanceHash === frozen?.termsHash &&
						agreement.termsHash === frozen?.termsHash &&
						agreement.version === frozen?.version
							? {
									id: agreement.id,
									version: agreement.version,
									hash: agreement.termsHash!,
									accepted: true,
									rateBps: Number(frozen.commissionPercent) * 100,
									currency: frozen.currency,
									validFrom: String((agreement.termsJson as any)?.effectiveFrom ?? ""),
									validTo: String((agreement.termsJson as any)?.effectiveTo ?? ""),
								}
							: null,
					performance: {
						status:
							booking.status === "cancelled"
								? "cancelled"
								: booking.noShowAt
									? "no_show"
									: booking.checkedOutAt && state.performance
										? "completed"
										: booking.checkedInAt
											? "checked_in"
											: "pending",
						evidenceId: state.performance?.reference ?? null,
					},
					collections: moneyEvidence("capture"),
					refunds: moneyEvidence("refund"),
				}
				const previousAdjustment = state.adjustments?.at(-1)
				const original = previousAdjustment?.assessment ?? state.assessment
				const adjustment =
					command.action === "adjust"
						? assessTourCommissionAdjustment({
								original: original ?? { eligible: false, reason: "missing" },
								input,
								recordedCommissionMinor: state.collections.reduce(
									(sum: number, item: any) => sum + item.amountMinor,
									0
								),
								disputeOpen: false,
							})
						: null
				if (adjustment && !adjustment.ok) throw Error(`ADJUSTMENT_BLOCKED:${adjustment.reason}`)
				const assessment = adjustment?.ok ? adjustment.assessment : assessTourCommission(input)
				if (!assessment.eligible) throw Error(`ASSESSMENT_BLOCKED:${assessment.reason}`)
				const match = buildFinancialReconciliationMatch({
					group: lines.map((line) => ({
						bookingId: booking.id,
						status: booking.status,
						currency: booking.currency,
						totalAmount: booking.totalAmount,
						confirmedAt: booking.confirmedAt,
						checkInDate: booking.checkInDate,
						checkOutDate: booking.checkOutDate,
						refundHandoffSnapshotJson: booking.refundHandoffSnapshotJson,
						contractSnapshotVersion: booking.contractSnapshotVersion,
						detailId: line.id,
						detailTotalAmount: line.totalAmount,
						detailTaxAmount: line.taxAmount,
						providerIdSnapshot: line.providerIdSnapshot,
						productNameSnapshot: line.productNameSnapshot,
						variantNameSnapshot: line.variantNameSnapshot,
						ratePlanNameSnapshot: line.ratePlanNameSnapshot,
						productName: null,
						variantName: null,
					})),
					financialEvidenceRows: [],
					taxRows: tax,
					providerId: actor.providerId,
					paymentTransactions: payments as any,
					settlementRecords: settlements as any,
					references: [],
				})
				if (
					match.status !== "matched" ||
					review?.reviewStatus !== "reviewed" ||
					review.reviewFingerprint !== match.comparisonFingerprint
				)
					throw Error("RECONCILIATION_NOT_REVIEWED_OR_STALE")
				if (command.action === "adjust") {
					if (!command.adjustmentReference || !command.expectedSourceFingerprint)
						throw Error("ADJUSTMENT_REFERENCE_REQUIRED")
					state.adjustments ??= []
					const existing = state.adjustments.find(
						(item: any) => item.reference === command.adjustmentReference
					)
					if (existing) {
						if (
							existing.sourceFingerprint !== sourceFingerprint ||
							digest(existing.input) !== digest(input) ||
							existing.previousSourceFingerprint !== command.expectedSourceFingerprint
						)
							throw Error("ADJUSTMENT_REPLAY_CONFLICT")
					} else {
						const previousSource = previousAdjustment?.sourceFingerprint ?? state.sourceFingerprint
						if (command.expectedSourceFingerprint !== previousSource)
							throw Error("ADJUSTMENT_STALE")
						if (!adjustment?.ok) throw Error("ADJUSTMENT_BLOCKED")
						state.adjustments.push({
							...adjustment,
							reference: command.adjustmentReference,
							input,
							previousSourceFingerprint: previousSource,
							sourceFingerprint,
							reviewedBy: actor.userId,
							reviewedAt: new Date().toISOString(),
							transferExecuted: false,
							documentType: "synthetic-adjustment-not-fiscal",
						})
					}
				} else {
					state.assessment = assessment
					state.assessmentInput = input
					state.sourceFingerprint = sourceFingerprint
					state.reviewedBy = actor.userId
					state.reviewedAt = new Date().toISOString()
				}
			} else {
				if (state.adjustments?.length) throw Error("ADJUSTMENT_REQUIRES_MANUAL_COLLECTION_REVIEW")
				if (!state.assessment?.eligible || state.sourceFingerprint !== sourceFingerprint)
					throw Error("ASSESSMENT_MISSING_OR_STALE")
				if (command.action === "document") {
					state.document ??= {
						reference: `SYNTHETIC-NOT-FISCAL:${booking.id}:${sourceFingerprint.slice(0, 16)}`,
						agreementIdentity: state.assessment.agreementIdentity,
						amountMinor: state.assessment.commissionMinor,
						currency: state.assessment.currency,
					}
				} else if (command.action === "record_collection") {
					const candidate = {
						reference: command.reference,
						amountMinor: command.amountMinor,
						currency: command.currency,
						status: "recorded" as const,
					}
					const collection = reviewTourCommissionCollection(
						state.assessment,
						state.document ?? null,
						[...state.collections, candidate]
					)
					if (!collection.ok) throw Error(`COLLECTION_BLOCKED:${collection.reason}`)
					if (!state.collections.some((item: any) => item.reference === candidate.reference))
						state.collections.push(candidate)
					state.collectionReview = collection
				} else {
					throw Error("ASSESSMENT_COMMAND_UNSUPPORTED")
				}
			}
		}
		await tx
			.update(Booking)
			.set({ lifecycleAuditJson: { ...audit, tourCommissionRehearsal: state } })
			.where(eq(Booking.id, booking.id))
		return {
			bookingId: booking.id,
			state,
			syntheticOnly: true,
			bankVerified: false,
			fiscalInvoiceVerified: false,
		}
	})
}
