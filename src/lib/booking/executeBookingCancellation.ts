import {
	Booking,
	BookingLineItem,
	BookingVoucher,
	DailyInventory,
	DomainEventOutbox,
	and,
	db,
	eq,
	first,
	InventoryLock,
	ne,
	sql,
	Variant,
} from "@/shared/infrastructure/db/compat"
import { z } from "zod"

import { refundCalculationRepository } from "@/container/financial.container"
import { invalidateBooking, invalidateFinancialProviderSummary } from "@/lib/cache/invalidation"
import { loadRefundCancellationContext } from "@/lib/financial/refundCancellationContext"
import {
	recordTourRefund,
	recordTourRefundQuote,
	recordTourVoucher,
} from "@/lib/tours/tourObservability"
import {
	buildPolicyFinancialPreviewFromSnapshot,
	createRefundQuoteBeforeCancellation,
	recordRefundLedgerFromQuote,
	type RefundQuote,
} from "@/modules/financial/public"
import { applyInventoryMutation } from "@/modules/inventory/public"
import { bookingNotificationRows } from "@/modules/booking/public"
import { publishBookingNotifications } from "@/lib/email/bookingNotifications"

const schema = z.object({
	bookingId: z.string().trim().min(1),
	refundQuoteId: z.string().trim().optional().nullable(),
	reason: z.string().trim().min(1).default("guest_cancelled"),
	cancelledAt: z.coerce.date().optional(),
	paymentTransactionId: z.string().trim().optional().nullable(),
	externalReference: z.string().trim().optional().nullable(),
	idempotencyKey: z.string().trim().optional().nullable(),
	preview: z.boolean().optional(),
})

function json(payload: unknown, status = 200) {
	return new Response(JSON.stringify(payload), {
		status,
		headers: { "Content-Type": "application/json" },
	})
}

function toExclusiveDate(isoDate: string): string {
	const date = new Date(`${isoDate}T00:00:00.000Z`)
	date.setUTCDate(date.getUTCDate() + 1)
	return date.toISOString().slice(0, 10)
}

async function readBody(request: Request): Promise<unknown> {
	const contentType = request.headers.get("content-type") ?? ""
	if (contentType.includes("application/json")) return request.json().catch(() => ({}))
	const form = await request.formData()
	return {
		bookingId: form.get("bookingId"),
		refundQuoteId: form.get("refundQuoteId") || undefined,
		reason: form.get("reason") || undefined,
		cancelledAt: form.get("cancelledAt") || undefined,
		paymentTransactionId: form.get("paymentTransactionId") || undefined,
		externalReference: form.get("externalReference") || undefined,
		idempotencyKey: form.get("idempotencyKey") || undefined,
	}
}

async function bookingIsTourSlot(bookingId: string): Promise<boolean> {
	const row = await db
		.select({ kind: Variant.kind })
		.from(BookingLineItem)
		.innerJoin(Variant, eq(Variant.id, BookingLineItem.variantId))
		.where(eq(BookingLineItem.bookingId, bookingId))
		.then(first)
	return String(row?.kind ?? "") === "tour_slot"
}

async function resolveQuote(params: {
	quoteId?: string | null
	context: NonNullable<Awaited<ReturnType<typeof loadRefundCancellationContext>>>
	providerId: string
	reason: string
	cancelledAt: Date
	idempotencyKey?: string | null
	createdBy: string
}): Promise<{ quote: RefundQuote; quoteCreated: boolean }> {
	const quoteId = String(params.quoteId ?? "").trim()
	if (quoteId) {
		const quote = await refundCalculationRepository.findQuoteById(quoteId)
		if (
			!quote ||
			quote.providerId !== params.providerId ||
			quote.bookingId !== params.context.booking.id
		) {
			throw new Error("REFUND_QUOTE_NOT_FOUND")
		}
		return { quote, quoteCreated: false }
	}
	const saved = await createRefundQuoteBeforeCancellation(
		{ repo: refundCalculationRepository },
		{
			bookingId: params.context.booking.id,
			providerId: params.providerId,
			reason: params.reason,
			currency: params.context.booking.currency,
			grossAmount: params.context.booking.grossAmount,
			cancelledAt: params.cancelledAt,
			bookedAt: params.context.booking.bookedAt,
			policySnapshot: params.context.policySnapshot,
			lines: params.context.lines,
			idempotencyKey:
				params.idempotencyKey ||
				`refund_quote:${params.providerId}:${params.context.booking.id}:${params.reason}`,
			createdBy: params.createdBy,
			expiresAt: new Date(params.cancelledAt.getTime() + 15 * 60 * 1000),
		}
	)
	return { quote: saved.quote, quoteCreated: saved.created }
}

export async function executeBookingCancellation(
	request: Request,
	auth: {
		user: { id: string }
		providerId: string
		actor?: "guest" | "provider"
	}
) {
	try {
		const parsed = schema.parse(await readBody(request))
		if (auth.actor === "guest") {
			parsed.reason = "guest_cancelled"
			parsed.cancelledAt = undefined
			parsed.paymentTransactionId = undefined
			parsed.externalReference = undefined
			parsed.idempotencyKey = parsed.preview
				? `guest-cancel-preview:${parsed.bookingId}:${Math.floor(Date.now() / 900000)}`
				: undefined
			if (!parsed.preview && !parsed.refundQuoteId)
				return json({ error: "cancellation_preview_required" }, 400)
		}
		let cancelledAt = parsed.cancelledAt ?? new Date()
		const context = await loadRefundCancellationContext({
			bookingId: parsed.bookingId,
			providerId: auth.providerId,
		})
		if (!context) return json({ error: "booking_not_found" }, 404)
		let quoteId = parsed.refundQuoteId
		const replay = context.booking.status === "cancelled"
		if (replay) {
			// A retry resumes the original cancellation; it cannot create another financial decision.
			const audit = context.booking.lifecycleAuditJson
			const originalId = typeof audit?.refundQuoteId === "string" ? audit.refundQuoteId : ""
			const originalDate = new Date(String(audit?.cancelledAt ?? ""))
			if (!originalId || !Number.isFinite(originalDate.getTime()))
				return json({ error: "cancelled_booking_requires_manual_review" }, 409)
			const original = await refundCalculationRepository.findQuoteById(originalId)
			if (
				!original ||
				original.bookingId !== context.booking.id ||
				original.providerId !== auth.providerId ||
				original.reason !== parsed.reason ||
				(quoteId && quoteId !== originalId)
			)
				return json({ error: "cancellation_replay_conflict" }, 409)
			quoteId = originalId
			cancelledAt = originalDate
		}
		if (!context.policySnapshot.cancellation) {
			return json({ error: "missing_cancellation_policy_snapshot" }, 409)
		}
		const isTour = await bookingIsTourSlot(context.booking.id)
		const { quote, quoteCreated } = await resolveQuote({
			quoteId,
			context,
			providerId: auth.providerId,
			reason: parsed.reason,
			cancelledAt,
			idempotencyKey: parsed.idempotencyKey,
			createdBy: auth.user.id,
		})
		if (quote.status !== "quoted") {
			if (isTour) {
				recordTourRefundQuote("manual_review", String(quote.status ?? "manual_review"))
			}
			return json({ error: "refund_quote_requires_manual_review", quote }, 409)
		}
		if (isTour) {
			recordTourRefundQuote("success", parsed.reason)
		}
		if (!replay && quote.expiresAt && new Date(quote.expiresAt).getTime() <= Date.now())
			return json({ error: "refund_quote_expired" }, 409)
		if (auth.actor === "guest" && quote.reason !== "guest_cancelled")
			return json({ error: "cancellation_quote_mismatch" }, 409)
		if (parsed.preview) return json({ preview: true, quote, quoteCreated, moneyMoved: false })
		const ledger = await recordRefundLedgerFromQuote(
			{ repo: refundCalculationRepository },
			{
				refundQuoteId: quote.id,
				appliedAt: cancelledAt,
				appliedBy: auth.user.id,
				paymentTransactionId: parsed.paymentTransactionId ?? null,
				externalReference: parsed.externalReference ?? null,
			}
		)
		if (isTour) {
			const quoteAmount = Number(quote.refundAmount ?? NaN)
			const ledgerAmount = Number(ledger.refundAmount ?? NaN)
			if (
				Number.isFinite(quoteAmount) &&
				Number.isFinite(ledgerAmount) &&
				Math.abs(quoteAmount - ledgerAmount) > 0.009
			) {
				recordTourRefund("amount_mismatch", parsed.reason)
			} else {
				recordTourRefund("success", parsed.reason)
			}
		}
		const financialPreview = buildPolicyFinancialPreviewFromSnapshot({
			providerId: auth.providerId,
			bookingId: context.booking.id,
			snapshot: context.policySnapshot,
			currency: context.booking.currency,
			grossAmount: context.booking.grossAmount,
			cancelledAt,
			bookedAt: context.booking.bookedAt,
			reason: parsed.reason,
			lines: context.lines,
			idPrefix: `cancel-preview:${auth.providerId}:${context.booking.id}`,
		})

		const locks = await db
			.select({ variantId: InventoryLock.variantId, date: InventoryLock.date })
			.from(InventoryLock)
			.where(eq(InventoryLock.bookingId, context.booking.id))
		const ranges = new Map<string, { from: string; lastDate: string }>()
		for (const lock of locks) {
			const variantId = String(lock.variantId ?? "").trim()
			const date = String(lock.date ?? "").trim()
			if (!variantId || !date) continue
			const range = ranges.get(variantId)
			if (!range) ranges.set(variantId, { from: date, lastDate: date })
			else {
				if (date < range.from) range.from = date
				if (date > range.lastDate) range.lastDate = date
			}
		}
		await applyInventoryMutation({
			mutate: async () => {
				await db.transaction(async (tx) => {
					const notifications = isTour
						? bookingNotificationRows(context.booking.id, "cancelled")
						: []
					if (notifications.length)
						await tx.insert(DomainEventOutbox).values(notifications).onConflictDoNothing()
					await tx
						.update(Booking)
						.set({
							status: "cancelled",
							lifecycleAuditJson: replay
								? context.booking.lifecycleAuditJson
								: {
										mode: "persisted_operation",
										cancelledAt: cancelledAt.toISOString(),
										previousStatus: context.booking.status,
										refundQuoteId: quote.id,
										refundLedgerId: ledger.id,
									},
							refundHandoffSnapshotJson: {
								state: "ledger_recorded",
								owner: "Finance",
								boundary: "refund_ledger",
								refundQuoteId: quote.id,
								refundLedgerId: ledger.id,
								refundAmount: ledger.refundAmount,
								currency: ledger.currency,
								financialPreview: financialPreview.preview,
							},
						} as any)
						.where(and(eq(Booking.id, context.booking.id), ne(Booking.status, "cancelled")))
					// A confirmed lock represents booked stock. Once cancelled it must no
					// longer contribute to availability; the booking lifecycle audit keeps
					// the cancellation evidence, while inventory locks remain live stock.
					const released = await tx
						.delete(InventoryLock)
						.where(eq(InventoryLock.bookingId, context.booking.id))
						.returning({
							variantId: InventoryLock.variantId,
							date: InventoryLock.date,
							quantity: InventoryLock.quantity,
						})
					// Only locks actually removed by this transaction decrement the capacity counter.
					for (const lock of released.sort((a, b) =>
						`${a.variantId}:${a.date}`.localeCompare(`${b.variantId}:${b.date}`)
					)) {
						await tx
							.update(DailyInventory)
							.set({
								reservedCount: sql`greatest(0, ${DailyInventory.reservedCount} - ${Number(lock.quantity)})`,
							})
							.where(
								and(
									eq(DailyInventory.variantId, lock.variantId),
									eq(DailyInventory.date, lock.date)
								)
							)
					}
				})
			},
			recompute: [...ranges.entries()].map(([variantId, range]) => ({
				variantId,
				from: range.from,
				to: toExclusiveDate(range.lastDate),
				reason: "booking_cancel",
				idempotencyKey: `booking_cancel:${context.booking.id}:${variantId}`,
			})),
			logContext: { action: "booking_cancel", bookingId: context.booking.id },
		})

		// Canonical cancel path voids tour vouchers (issued/redeemed → void). No UI shortcut.
		const voucher = await db
			.select({ id: BookingVoucher.id, status: BookingVoucher.status })
			.from(BookingVoucher)
			.where(eq(BookingVoucher.bookingId, context.booking.id))
			.then(first)
		let voucherStatus: string | null = voucher ? String(voucher.status) : null
		if (voucher && ["issued", "redeemed"].includes(String(voucher.status))) {
			await db
				.update(BookingVoucher)
				.set({ status: "void", updatedAt: cancelledAt } as any)
				.where(eq(BookingVoucher.id, voucher.id))
			voucherStatus = "void"
			recordTourVoucher("void")
		}

		await invalidateBooking(context.booking.id, auth.providerId)
		void invalidateFinancialProviderSummary({
			providerId: auth.providerId,
			reason: "refund_ledger_recorded",
		})

		const notification = await publishBookingNotifications({ bookingId: context.booking.id }).catch(
			() => ({ deferred: true })
		)
		return json({
			notification,
			bookingId: context.booking.id,
			status: "cancelled",
			quote,
			quoteCreated,
			ledger,
			financialPreview,
			voucherStatus,
		})
	} catch (error) {
		if (error instanceof Response) return error
		if (error instanceof z.ZodError)
			return json({ error: "validation_error", issues: error.issues }, 400)
		const message = error instanceof Error ? error.message : "internal_error"
		if (message === "REFUND_QUOTE_NOT_FOUND") return json({ error: message }, 404)
		return json({ error: message }, 500)
	}
}
