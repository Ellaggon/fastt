import { TourDepartureInstance } from "@/shared/infrastructure/db/schema/tables"
import { commercialAgreementStatus } from "@/modules/financial/commercial-agreements"
import { revalidateTourAgreement } from "@/modules/financial/commercial-agreement-rollout"
import { bookingNotificationRows } from "../booking-notification-outbox"
import {
	first,
	and,
	Booking,
	BookingPolicySnapshot,
	BookingLineItem,
	BookingTaxFee,
	BookingVoucher,
	db,
	DomainEventOutbox,
	eq,
	Hold,
	InventoryLock,
	Product,
	RatePlan,
	sql,
	Tour,
	TourBookingQuestion,
	TourSlotProfile,
	User,
	Variant,
} from "@/shared/infrastructure/db/compat"

import { resolveRatePlanNameColumn } from "@/lib/rates/ratePlanSchemaCompat"
import type {
	BookingFromHoldRepositoryPort,
	CreateBookingFromHoldInput,
	CreateBookingFromHoldResult,
} from "@/modules/booking/application/ports/BookingFromHoldRepositoryPort"
import type { HoldPolicySnapshot } from "@/modules/policies/public"
import { quoteExtraAmount, type PriceQuote } from "@/modules/pricing/public"
import {
	HOLD_COMMERCIAL_SNAPSHOT_VERSION,
	isHoldCommercialSnapshot,
	type HoldCommercialSnapshot,
} from "@/modules/inventory/public"
import { readTourBookingQuestionSnapshot } from "@/lib/tours/tourBookingQuestionsSnapshot"

type BookingPricingSnapshot = {
	commercialAgreement?: HoldCommercialSnapshot["commercialAgreement"]
	ratePlanId: string
	currency: string
	occupancy: number
	occupancyDetail: {
		adults: number
		children: number
		infants: number
	}
	from: string
	to: string
	nights: number
	totalPrice: number
	days: Array<{
		date: string
		price: number
		pricingBreakdownV2?: {
			base: number
			occupancyAdjustment: number
			rules: number
			final: number
		}
		pricingSource?: "v2"
	}>
	pricingBreakdownV2?: {
		base: number
		occupancyAdjustment: number
		rules: number
		final: number
	}
	pricingSource?: "v2"
	priceQuote: PriceQuote
}

function compactName(parts: Array<string | null | undefined>): string | null {
	const value = parts
		.map((part) => String(part ?? "").trim())
		.filter(Boolean)
		.join(" ")
	return value || null
}

function resolveHoldDateRange(
	holdRows: Array<{ date: string }>
): { from: string; to: string } | null {
	const sortedDates = holdRows
		.map((row) => String(row.date))
		.filter(Boolean)
		.sort((a, b) => a.localeCompare(b))
	if (!sortedDates.length) return null
	const from = sortedDates[0]
	const lastDate = sortedDates[sortedDates.length - 1]
	const checkOutDate = new Date(`${lastDate}T00:00:00.000Z`)
	checkOutDate.setUTCDate(checkOutDate.getUTCDate() + 1)
	return { from, to: checkOutDate.toISOString().slice(0, 10) }
}

function buildSnapshotFromHoldLifecycle(params: {
	commercialSnapshotJson: unknown
	priceQuoteId: string | null
	variantId: string
	ratePlanId: string
	checkIn: string
	checkOut: string
	holdRows: Array<{ date: string; quantity: number }>
}): BookingPricingSnapshot | null {
	if (!isHoldCommercialSnapshot(params.commercialSnapshotJson)) return null
	const snapshot = params.commercialSnapshotJson
	if (
		snapshot.priceQuote.quoteId !== params.priceQuoteId ||
		snapshot.priceQuote.context.variantId !== params.variantId ||
		snapshot.priceQuote.context.ratePlanId !== params.ratePlanId ||
		snapshot.priceQuote.context.checkIn !== params.checkIn ||
		snapshot.priceQuote.context.checkOut !== params.checkOut
	) {
		return null
	}

	const ratePlanId = String(snapshot.ratePlanId ?? "").trim()
	const currency = String(snapshot.currency ?? "USD").trim() || "USD"
	const from = String(snapshot.from ?? "").trim()
	const to = String(snapshot.to ?? "").trim()
	const nights = Number(snapshot.nights ?? 0)
	const totalPrice = Number(snapshot.totalPrice ?? NaN)
	const occupancyDetailRaw = snapshot.occupancyDetail as
		| { adults?: unknown; children?: unknown; infants?: unknown }
		| undefined
	if (!occupancyDetailRaw || typeof occupancyDetailRaw !== "object") return null
	const occupancyDetail = {
		adults: Math.max(1, Number(occupancyDetailRaw?.adults ?? 1)),
		children: Math.max(0, Number(occupancyDetailRaw?.children ?? 0)),
		infants: Math.max(0, Number(occupancyDetailRaw?.infants ?? 0)),
	}
	const pricingBreakdownV2Raw = snapshot.pricingBreakdownV2 as
		| { base?: unknown; occupancyAdjustment?: unknown; rules?: unknown; final?: unknown }
		| undefined
	const pricingBreakdownV2 =
		pricingBreakdownV2Raw &&
		Number.isFinite(Number(pricingBreakdownV2Raw.base)) &&
		Number.isFinite(Number(pricingBreakdownV2Raw.occupancyAdjustment)) &&
		Number.isFinite(Number(pricingBreakdownV2Raw.rules)) &&
		Number.isFinite(Number(pricingBreakdownV2Raw.final))
			? {
					base: Number(pricingBreakdownV2Raw.base),
					occupancyAdjustment: Number(pricingBreakdownV2Raw.occupancyAdjustment),
					rules: Number(pricingBreakdownV2Raw.rules),
					final: Number(pricingBreakdownV2Raw.final),
				}
			: undefined
	const days = Array.isArray(snapshot.days)
		? snapshot.days
				.map((day) => ({
					date: String((day as any)?.date ?? "").trim(),
					price: Number((day as any)?.price ?? NaN),
					pricingBreakdownV2: (day as any)?.pricingBreakdownV2 as
						| { base?: unknown; occupancyAdjustment?: unknown; rules?: unknown; final?: unknown }
						| undefined,
					pricingSource: String((day as any)?.pricingSource ?? "").trim(),
				}))
				.filter((day) => day.date.length > 0 && Number.isFinite(day.price))
		: []
	if (!ratePlanId || !from || !to) return null
	if (!Number.isFinite(nights) || nights < 1) return null
	if (!Number.isFinite(totalPrice) || totalPrice <= 0) return null
	if (!days.length) return null
	const priceQuote = snapshot.priceQuote

	const lockDates = new Set(params.holdRows.map((row) => String(row.date)))
	const snapshotDates = new Set(days.map((day) => day.date))
	for (const lockDate of lockDates) {
		if (!snapshotDates.has(lockDate)) return null
	}

	return {
		ratePlanId,
		currency,
		commercialAgreement: snapshot.commercialAgreement,
		occupancy: Math.max(1, Math.round(occupancyDetail.adults + occupancyDetail.children)),
		occupancyDetail: {
			adults: Math.max(1, Math.round(occupancyDetail.adults)),
			children: Math.max(0, Math.round(occupancyDetail.children)),
			infants: Math.max(0, Math.round(occupancyDetail.infants)),
		},
		from,
		to,
		nights: Math.max(1, Math.round(nights)),
		totalPrice: Number(priceQuote.totalAmount.toFixed(2)),
		days: days.map((day) => ({
			date: day.date,
			price: Number(day.price.toFixed(2)),
			pricingBreakdownV2:
				day.pricingBreakdownV2 &&
				Number.isFinite(Number(day.pricingBreakdownV2.base)) &&
				Number.isFinite(Number(day.pricingBreakdownV2.occupancyAdjustment)) &&
				Number.isFinite(Number(day.pricingBreakdownV2.rules)) &&
				Number.isFinite(Number(day.pricingBreakdownV2.final))
					? {
							base: Number(Number(day.pricingBreakdownV2.base).toFixed(2)),
							occupancyAdjustment: Number(
								Number(day.pricingBreakdownV2.occupancyAdjustment).toFixed(2)
							),
							rules: Number(Number(day.pricingBreakdownV2.rules).toFixed(2)),
							final: Number(Number(day.pricingBreakdownV2.final).toFixed(2)),
						}
					: undefined,
			pricingSource: day.pricingSource === "v2" ? "v2" : undefined,
		})),
		pricingBreakdownV2: pricingBreakdownV2
			? {
					base: Number(pricingBreakdownV2.base.toFixed(2)),
					occupancyAdjustment: Number(pricingBreakdownV2.occupancyAdjustment.toFixed(2)),
					rules: Number(pricingBreakdownV2.rules.toFixed(2)),
					final: Number(pricingBreakdownV2.final.toFixed(2)),
				}
			: undefined,
		pricingSource: snapshot.pricingSource === "v2" ? "v2" : undefined,
		priceQuote,
	}
}

export class BookingFromHoldRepository implements BookingFromHoldRepositoryPort {
	async createBookingFromHold(
		input: CreateBookingFromHoldInput
	): Promise<CreateBookingFromHoldResult> {
		const holdId = String(input.holdId ?? "").trim()
		if (!holdId) throw new Error("HOLD_NOT_FOUND")

		return db.transaction(async (tx) => {
			const holdRows = await tx
				.select({
					id: InventoryLock.id,
					holdId: InventoryLock.holdId,
					variantId: InventoryLock.variantId,
					date: InventoryLock.date,
					quantity: InventoryLock.quantity,
					expiresAt: InventoryLock.expiresAt,
					bookingId: InventoryLock.bookingId,
				})
				.from(InventoryLock)
				.where(eq(InventoryLock.holdId, holdId))

			if (!holdRows.length) throw new Error("HOLD_NOT_FOUND")
			const holdDateRange = resolveHoldDateRange(
				holdRows.map((row) => ({ date: String(row.date ?? "") }))
			)
			if (!holdDateRange) throw new Error("HOLD_NOT_FOUND")

			const linkedBookingId = holdRows.find((row) => row.bookingId)?.bookingId
			if (linkedBookingId) {
				const existingBooking = await tx
					.select({ id: Booking.id, status: Booking.status, userId: Booking.userId })
					.from(Booking)
					.where(eq(Booking.id, linkedBookingId))
					.then(first)
				if (!existingBooking) throw new Error("HOLD_ALREADY_CONFIRMED")
				if (!input.userId || existingBooking.userId !== input.userId) {
					throw new Error("HOLD_OWNED_BY_ANOTHER_USER")
				}
				const variantId = String(holdRows[0].variantId)
				const variant = await tx
					.select({ productId: Variant.productId })
					.from(Variant)
					.where(eq(Variant.id, variantId))
					.then(first)
				if (!variant) throw new Error("HOLD_NOT_FOUND")
				return {
					bookingId: existingBooking.id,
					status: existingBooking.status ?? "confirmed",
					idempotent: true,
					variantId,
					productId: variant.productId,
					availabilityRange: holdDateRange,
				}
			}

			const now = new Date()
			if (holdRows.some((row) => new Date(row.expiresAt) < now)) {
				throw new Error("HOLD_EXPIRED")
			}

			const variantIds = [...new Set(holdRows.map((row) => String(row.variantId)).filter(Boolean))]
			if (variantIds.length !== 1) throw new Error("INVENTORY_CONFLICT")
			const variantId = variantIds[0]

			const variant = await tx
				.select({
					productId: Variant.productId,
					variantName: Variant.name,
					kind: Variant.kind,
				})
				.from(Variant)
				.where(eq(Variant.id, variantId))
				.then(first)
			if (!variant) throw new Error("HOLD_NOT_FOUND")

			const product = await tx
				.select({
					id: Product.id,
					providerId: Product.providerId,
					productName: Product.name,
				})
				.from(Product)
				.where(eq(Product.id, variant.productId))
				.then(first)
			if (!product) throw new Error("HOLD_NOT_FOUND")
			if (!product.providerId) throw new Error("PROVIDER_OWNERSHIP_REQUIRED")

			const hold = await tx
				.select({
					variantId: Hold.variantId,
					ratePlanId: Hold.ratePlanId,
					checkIn: Hold.checkIn,
					checkOut: Hold.checkOut,
					policySnapshotJson: Hold.policySnapshotJson,
					guestExpectationsSnapshotJson: Hold.guestExpectationsSnapshotJson,
					commercialSnapshotVersion: Hold.commercialSnapshotVersion,
					commercialSnapshotJson: Hold.commercialSnapshotJson,
					priceQuoteId: Hold.priceQuoteId,
				})
				.from(Hold)
				.where(eq(Hold.id, holdId))
				.then(first)
			const holdSnapshot = hold?.policySnapshotJson as HoldPolicySnapshot | null | undefined
			if (!holdSnapshot || typeof holdSnapshot !== "object") {
				throw new Error("INVENTORY_CONFLICT")
			}

			const snapshot = buildSnapshotFromHoldLifecycle({
				commercialSnapshotJson: hold?.commercialSnapshotJson,
				priceQuoteId: hold?.priceQuoteId ?? null,
				variantId,
				ratePlanId: String(hold?.ratePlanId ?? ""),
				checkIn: String(hold?.checkIn ?? ""),
				checkOut: String(hold?.checkOut ?? ""),
				holdRows: holdRows.map((row) => ({
					date: String(row.date),
					quantity: Number(row.quantity ?? 1),
				})),
			})
			if (hold?.commercialSnapshotVersion !== HOLD_COMMERCIAL_SNAPSHOT_VERSION || !snapshot) {
				throw new Error("HOLD_COMMERCIAL_SNAPSHOT_MISSING")
			}
			if (input.priceQuoteId && snapshot.priceQuote.quoteId !== input.priceQuoteId) {
				throw new Error("PRICE_QUOTE_MISMATCH")
			}

			const adults = Number(snapshot.occupancyDetail.adults ?? 1)
			const children = Number(snapshot.occupancyDetail.children ?? 0)
			const infants = Number(snapshot.occupancyDetail.infants ?? 0)
			const bookingId = crypto.randomUUID()
			const priceQuote = snapshot.priceQuote
			const baseTotal = Number(priceQuote.baseAmount)
			const ratePlanName = await resolveRatePlanNameColumn()
			const ratePlan = await tx
				.select({ name: ratePlanName })
				.from(RatePlan)
				.where(eq(RatePlan.id, snapshot.ratePlanId))
				.then(first)
			const guest = input.userId
				? await tx
						.select({
							email: User.email,
							firstName: User.firstName,
							lastName: User.lastName,
						})
						.from(User)
						.where(eq(User.id, input.userId))
						.then(first)
				: null
			const guestNameSnapshot = guest ? compactName([guest.firstName, guest.lastName]) : null
			const guestEmailSnapshot = String(guest?.email ?? "").trim() || null
			const isTourSlot =
				String(variant.kind ?? "")
					.trim()
					.toLowerCase() === "tour_slot"
			if (
				isTourSlot &&
				product.providerId &&
				revalidateTourAgreement(product.providerId, Boolean(snapshot.commercialAgreement))
			) {
				const agreement = product.providerId
					? await commercialAgreementStatus(product.providerId)
					: null
				const terms = agreement?.agreement?.termsJson as {
					sellerName?: string
					commissionPercent?: number
					commissionBase?: string
					currency?: string
				} | null
				if (
					agreement?.state !== "active" ||
					!snapshot.commercialAgreement ||
					snapshot.commercialAgreement.id !== agreement.agreement?.id ||
					snapshot.commercialAgreement.termsHash !== agreement.agreement?.termsHash ||
					snapshot.commercialAgreement.version !== agreement.agreement?.version ||
					snapshot.commercialAgreement.sellerName !== terms?.sellerName ||
					snapshot.commercialAgreement.commissionPercent !== terms?.commissionPercent ||
					snapshot.commercialAgreement.commissionBase !== terms?.commissionBase ||
					snapshot.commercialAgreement.currency !== terms?.currency
				)
					throw new Error("COMMERCIAL_AGREEMENT_CHANGED")
			}
			const snapshottedQuestions = readTourBookingQuestionSnapshot(
				hold?.guestExpectationsSnapshotJson
			)
			const configuredQuestions = isTourSlot
				? (snapshottedQuestions ??
					(await tx
						.select({
							id: TourBookingQuestion.id,
							code: TourBookingQuestion.code,
							label: TourBookingQuestion.label,
							required: TourBookingQuestion.isRequired,
						})
						.from(TourBookingQuestion)
						.where(eq(TourBookingQuestion.productId, product.id))))
				: []
			const submittedAnswers = new Map<string, string>()
			for (const answer of input.tourAnswers ?? []) {
				const questionId = String(answer?.questionId ?? "").trim()
				const value = String(answer?.value ?? "").trim()
				if (!questionId || value.length > 500 || submittedAnswers.has(questionId)) {
					throw new Error("INVALID_TOUR_ANSWERS")
				}
				submittedAnswers.set(questionId, value)
			}
			const configuredQuestionIds = new Set(
				configuredQuestions.map((question) => String(question.id))
			)
			if (
				[...submittedAnswers.keys()].some((questionId) => !configuredQuestionIds.has(questionId))
			) {
				throw new Error("INVALID_TOUR_ANSWERS")
			}
			if (
				configuredQuestions.some(
					(question) => Boolean(question.required) && !submittedAnswers.get(String(question.id))
				)
			) {
				throw new Error("missing_required_answers")
			}
			const tourAnswers = configuredQuestions
				.map((question) => {
					const value = submittedAnswers.get(String(question.id))
					if (!value) return null
					return {
						questionId: String(question.id),
						code: String(question.code),
						label: String(question.label),
						value,
					}
				})
				.filter(Boolean)
			const submittedLeadName = String(input.leadName ?? "").trim()
			if (submittedLeadName.length > 160 || (isTourSlot && submittedLeadName.length < 2)) {
				throw new Error("INVALID_LEAD_CONTACT")
			}
			const tourMeetingPointSnapshot = isTourSlot
				? await tx
						.select({
							productMeetingPoint: Tour.meetingPointJson,
							slotMeetingPoint: TourSlotProfile.meetingPointOverrideJson,
							departureTime: TourSlotProfile.departureTime,
							dateDepartureTime: TourDepartureInstance.departureTimeOverride,
						})
						.from(Tour)
						.leftJoin(TourSlotProfile, eq(TourSlotProfile.variantId, variantId))
						.leftJoin(
							TourDepartureInstance,
							and(
								eq(TourDepartureInstance.variantId, variantId),
								eq(TourDepartureInstance.date, snapshot.from),
								eq(TourDepartureInstance.providerId, product.providerId)
							)
						)
						.where(eq(Tour.productId, product.id))
						.then(first)
				: null
			// Snapshot the slot override first so the traveler receives the precise
			// departure-point instructions even if a provider edits the tour later.
			const meetingPointSnapshot =
				tourMeetingPointSnapshot?.slotMeetingPoint ??
				tourMeetingPointSnapshot?.productMeetingPoint ??
				null
			const departureTimeSnapshot =
				tourMeetingPointSnapshot?.dateDepartureTime?.trim() ||
				tourMeetingPointSnapshot?.departureTime?.trim() ||
				null
			const lifecycleAuditSnapshot = {
				mode: "derived_visibility",
				createdAt: now.toISOString(),
				storedStatus: "confirmed",
				derivedStatesAreNotPersistedOperations: true,
			}
			const refundHandoffSnapshot = {
				state: "not_applicable",
				owner: "Payments & Finance",
				boundary: "visibility_only",
				reason: "Booking confirmation does not create a refund workflow.",
			}

			const taxBreakdown = priceQuote.taxesAndFees
			const taxesAmount = quoteExtraAmount(priceQuote)
			// A hold is commercial evidence, not a hint. Confirmation materializes its
			// immutable PriceQuote rather than consulting current pricing or tax rules.
			const finalTotal = Number(priceQuote.totalAmount.toFixed(2))

			await tx.insert(Booking).values({
				id: bookingId,
				providerId: product.providerId,
				userId: input.userId ?? null,
				ratePlanId: snapshot.ratePlanId,
				bookingDate: now,
				checkInDate: snapshot.from,
				checkOutDate: snapshot.to,
				numAdults: Math.max(1, adults),
				numChildren: Math.max(0, children),
				totalAmount: finalTotal,
				status: "confirmed",
				operationalStatus: "pending_arrival",
				currency: snapshot.currency,
				source: String(input.source ?? "web"),
				confirmedAt: now,
				guestEmailSnapshot,
				guestNameSnapshot: submittedLeadName || guestNameSnapshot,
				guestContactSnapshotJson: {
					email: guestEmailSnapshot,
					name: submittedLeadName || guestNameSnapshot,
					userId: input.userId ?? null,
					...(isTourSlot
						? {
								productName: product.productName,
								variantName: variant.variantName ?? null,
								departureDate: snapshot.from,
								...(departureTimeSnapshot ? { departureTime: departureTimeSnapshot } : {}),
							}
						: {}),
					...(meetingPointSnapshot ? { meetingPoint: meetingPointSnapshot } : {}),
					...(tourAnswers.length ? { tourAnswers } : {}),
				},
				lifecycleAuditJson: lifecycleAuditSnapshot,
				refundHandoffSnapshotJson: refundHandoffSnapshot,
				guestExpectationsSnapshotJson: hold?.guestExpectationsSnapshotJson ?? null,
				contractSnapshotVersion: "reservations_contract_snapshot_v1",
			} as any)

			await tx.insert(BookingLineItem).values({
				id: crypto.randomUUID(),
				bookingId,
				variantId,
				ratePlanId: snapshot.ratePlanId,
				checkIn: snapshot.from,
				checkOut: snapshot.to,
				adults: Math.max(1, adults),
				children: Math.max(0, children),
				subtotalAmount: Number(baseTotal.toFixed(2)),
				taxAmount: taxesAmount,
				totalAmount: finalTotal,
				pricingBreakdownJson: {
					commercialAgreement: snapshot.commercialAgreement ?? null,
					nights: snapshot.days.map((day) => ({ date: day.date, price: day.price })),
					totalPrice: finalTotal,
					currency: snapshot.currency,
					priceQuote,
					ratePlanId: snapshot.ratePlanId,
					occupancyDetail: {
						adults: Math.max(1, adults),
						children: Math.max(0, children),
						infants: Math.max(0, infants),
					},
					pricingBreakdownV2: snapshot.pricingBreakdownV2 ?? null,
					pricingSource: snapshot.pricingSource ?? null,
				},
				providerIdSnapshot: product.providerId ?? null,
				productIdSnapshot: product.id,
				productNameSnapshot: product.productName,
				variantNameSnapshot: variant.variantName,
				ratePlanNameSnapshot: ratePlan?.name ?? null,
				occupancySnapshotJson: {
					adults: Math.max(1, adults),
					children: Math.max(0, children),
					infants: Math.max(0, infants),
					label: `${Math.max(1, adults)} adults · ${Math.max(0, children)} children · ${Math.max(0, infants)} infants`,
				},
				createdAt: now,
			} as any)

			const policyRows = [
				holdSnapshot.cancellation,
				holdSnapshot.payment,
				holdSnapshot.no_show,
				holdSnapshot.check_in,
			]
				.filter((row): row is NonNullable<typeof row> => Boolean(row))
				.map((row) => ({
					id: crypto.randomUUID(),
					bookingId,
					category: row.category,
					policyId: row.policyId,
					policySnapshotJson: row,
					createdAt: now,
				}))
			if (policyRows.length > 0) {
				await tx.insert(BookingPolicySnapshot).values(policyRows as any)
			}

			const isTourProduct = await tx
				.select({ productId: Tour.productId })
				.from(Tour)
				.where(eq(Tour.productId, variant.productId))
				.then(first)
			if (isTourProduct) {
				const notifications = bookingNotificationRows(bookingId, "confirmed")
				if (notifications.length)
					await tx.insert(DomainEventOutbox).values(notifications).onConflictDoNothing()
				const voucherCode = `FT-${bookingId.replace(/-/g, "").slice(0, 10).toUpperCase()}`
				await tx.insert(BookingVoucher).values({
					id: crypto.randomUUID(),
					bookingId,
					code: voucherCode,
					status: "issued",
					issuedAt: now,
					instructionsJson: {
						productName: product.productName,
						departureDate: snapshot.from,
						...(departureTimeSnapshot ? { departureTime: departureTimeSnapshot } : {}),
						participants: {
							adults: Math.max(1, adults),
							children: Math.max(0, children),
							infants: Math.max(0, infants),
						},
						...(meetingPointSnapshot ? { meetingPoint: meetingPointSnapshot } : {}),
						note: "Presenta este voucher el día de la salida.",
					},
					qrPayload: voucherCode,
					createdAt: now,
					updatedAt: now,
				} as any)
			}

			const taxLines = [
				...taxBreakdown.taxes.included,
				...taxBreakdown.taxes.excluded,
				...taxBreakdown.fees.included,
				...taxBreakdown.fees.excluded,
			]
			await tx.insert(BookingTaxFee).values(
				(taxLines.length > 0 ? taxLines : [null]).map((line) => ({
					id: crypto.randomUUID(),
					bookingId,
					name: line?.name ?? "Sin impuestos ni cargos adicionales",
					breakdownJson: taxBreakdown,
					totalAmount: Number(line?.amount ?? 0),
					createdAt: now,
				})) as any
			)

			const consumeRes = await tx
				.update(InventoryLock)
				.set({ bookingId } as any)
				.where(and(eq(InventoryLock.holdId, holdId), sql`${InventoryLock.bookingId} is null`))
				.returning({ id: InventoryLock.id })

			const affected = Array.isArray(consumeRes)
				? consumeRes.length
				: Number((consumeRes as any)?.rowsAffected ?? (consumeRes as any)?.changes ?? 0)
			if (affected !== holdRows.length) {
				throw new Error("HOLD_ALREADY_CONFIRMED")
			}

			return {
				bookingId,
				status: "confirmed",
				idempotent: false,
				variantId,
				productId: variant.productId,
				availabilityRange: holdDateRange,
			}
		})
	}
}
