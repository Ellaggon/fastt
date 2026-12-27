import { TourDepartureInstance } from "@/shared/infrastructure/db/schema/tables"
import { afterEach, expect, it, vi } from "vitest"
import { writeFileSync } from "node:fs"
import { describePostgres as describe } from "../setup/postgres-suite"

import {
	and,
	Booking,
	BookingLineItem,
	BookingPolicySnapshot,
	BookingVoucher,
	CommissionSnapshot,
	FinancialSettlementRecord,
	db,
	DailyInventory,
	DomainEventOutbox,
	ProductGeoPlace,
	EffectiveAvailability,
	EffectivePricing,
	EffectiveRestriction,
	Hold,
	InventoryLock,
	eq,
	PaymentTransaction,
	Product,
	Provider,
	ProviderUser,
	RefundLedger,
	RefundQuote,
	ProviderCommercialLine,
	ProviderTaxConfiguration,
	RatePlan,
	SearchUnitView,
	Tour,
	TourSlotProfile,
	User,
	Variant,
	VariantCapacity,
	VariantInventoryConfig,
} from "@/shared/infrastructure/db/compat"

import { POST as holdPost } from "@/pages/api/inventory/hold"
import { POST as bookingConfirmPost } from "@/pages/api/booking/confirm"
import { POST as checkInPost } from "@/pages/api/booking/check-in"
import { POST as tourOperationsPost } from "@/pages/api/booking/tour-operations"
import { POST as cancelPost } from "@/pages/api/booking/cancel"
import { POST as guestCancelPost } from "@/pages/api/trips/[bookingId]/cancel"
import { publishBookingNotifications } from "@/lib/email/bookingNotifications"
import { publishComplianceOutbox } from "@/lib/casework/compliance-casework"
import * as emailTransport from "@/lib/email/sendTransactionalEmail"
import { POST as recordTransaction } from "@/pages/api/internal/financial/transactions"
import { POST as recordSettlement } from "@/pages/api/internal/financial/settlements"
import { POST as recordReference } from "@/pages/api/internal/financial/references"
import { POST as tourFinanceRehearsal } from "@/pages/api/internal/financial/tour-commission-rehearsal"
import { GET as readReconciliation } from "@/pages/api/internal/financial/reconciliation"
import { POST as reviewReconciliation } from "@/pages/api/internal/financial/reconciliation-matches/review"
import { resolveCommissionAgreementForBooking } from "@/lib/financial/resolveCommissionAgreementForBooking"
import { createCommissionSnapshotForBooking } from "@/modules/financial/public"
import {
	commissionSnapshotRepository,
	financialReferenceRepository,
} from "@/container/financial.container"
import {
	assessTourCommission,
	reviewTourCommissionCollection,
} from "@/modules/financial/domain/tour-commission-assessment"
import { guestTripQueryRepository } from "@/container/booking.container"
import { getGuestTripConfirmation } from "@/modules/booking/application/use-cases/get-guest-trip-confirmation"
import { searchOffers, inventoryHoldRepository } from "@/container"
import { releaseExpiredHolds } from "@/modules/inventory/public"
import { createPolicyCapa6, replacePolicyAssignmentCapa6 } from "@/modules/policies/public"
import { tourDepartureToStay } from "@/lib/tours/tourSemantics"
import {
	listTourInventoryIncidents,
	recordMissingTourAvailability,
} from "@/lib/tours/inventory-incidents"
import { assignTourRatePlanPolicies } from "../test-support/tour-policy-fixture"
import { buildOccupancyKey } from "@/shared/domain/occupancy"
import { markProductPublished } from "../test-support/catalog-db-test-data"
import { waitForProductSurfaceRefreshes } from "@/lib/cache/invalidation"
import { listCommercialSellabilityRulesForScopes } from "@/lib/commercial-rules/commercialRulesRepository"
import {
	createRestrictionsSurfaceRule,
	setRestrictionsSurfaceRuleActive,
} from "@/lib/rates/restrictionsSurface"
import { ensureTourCommercialAgreementFixture } from "../test-support/commercial-agreement-fixture"
import { upsertGeoPlace } from "@/shared/infrastructure/test-support/db-test-data"

type SupabaseTestUser = { id: string; email: string }

function withSupabaseAuthStub<T>(
	usersByToken: Record<string, SupabaseTestUser>,
	fn: () => Promise<T>
) {
	const prevUrl = process.env.SUPABASE_URL
	const prevAnon = process.env.SUPABASE_ANON_KEY
	const prevFetch = globalThis.fetch

	process.env.SUPABASE_URL = "https://supabase.test"
	process.env.SUPABASE_ANON_KEY = "sb_publishable_test"

	globalThis.fetch = (async (input: any, init?: any) => {
		const url = typeof input === "string" ? input : String(input?.url || "")
		const expected = `${process.env.SUPABASE_URL}/auth/v1/user`
		if (url !== expected) return new Response("fetch not mocked", { status: 500 })

		const headers = init?.headers
		const authHeader =
			typeof headers?.get === "function"
				? headers.get("Authorization") || headers.get("authorization")
				: headers?.Authorization || headers?.authorization
		const token = typeof authHeader === "string" ? authHeader.replace(/^Bearer\s+/i, "").trim() : ""
		const user = usersByToken[token]
		if (!user) return new Response("Unauthorized", { status: 401 })

		return new Response(JSON.stringify({ id: user.id, email: user.email }), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		})
	}) as any

	return fn().finally(() => {
		globalThis.fetch = prevFetch
		if (prevUrl === undefined) delete process.env.SUPABASE_URL
		else process.env.SUPABASE_URL = prevUrl
		if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY
		else process.env.SUPABASE_ANON_KEY = prevAnon
	})
}

function makeAuthedJsonRequest(params: {
	path: string
	token?: string
	body: Record<string, unknown>
}): Request {
	const headers = new Headers({ "Content-Type": "application/json" })
	if (params.token)
		headers.set("cookie", `sb-access-token=${encodeURIComponent(params.token)}; sb-refresh-token=r`)
	return new Request(`http://localhost:4321${params.path}`, {
		method: "POST",
		body: JSON.stringify(params.body),
		headers,
	})
}

async function readJson(res: Response) {
	const txt = await res.text()
	return txt ? JSON.parse(txt) : null
}

async function seedTourCommercialReady(params: {
	productId: string
	geoPlaceId: string
	variantId: string
	ratePlanId: string
	departureTime: string
	maxPax: number
	departureDate: string
	meetingPoint: Record<string, unknown>
	occupancy: { adults: number; children: number; infants: number }
	unitPrice?: number
	agreementRelease?: boolean
	providerId?: string
	commissionPercent?: number
}) {
	const providerId = params.providerId ?? "prov_test"
	const unitPrice = params.unitPrice ?? 80
	const occupancyKey = buildOccupancyKey(params.occupancy)

	await db
		.insert(Provider)
		.values({ id: providerId, legalName: "Synthetic provider" })
		.onConflictDoNothing()
	if (params.agreementRelease !== false)
		await ensureTourCommercialAgreementFixture(providerId, params.commissionPercent)

	await upsertGeoPlace({
		id: params.geoPlaceId,
		canonicalName: `Tour Dest ${params.geoPlaceId}`,
		placeType: "city",
		countryCode: "BO",
		slug: params.geoPlaceId,
	})

	await db
		.insert(Product)
		.values({
			id: params.productId,
			name: "City Tour",
			productType: "Tour",
			providerId,
		} as any)
		.onConflictDoNothing()
	await db
		.insert(ProductGeoPlace)
		.values({
			id: `test-primary-${params.productId}`,
			productId: params.productId,
			placeId: params.geoPlaceId,
			role: "primary_discovery",
			isPrimary: true,
			source: "test_fixture",
		} as any)
		.onConflictDoNothing()
	await markProductPublished(params.productId)

	await db
		.insert(Tour)
		.values({
			productId: params.productId,
			experienceFormat: "guided_tour",
			formatContractVersion: 1,
			duration: "3h",
			durationMinutes: 180,
			difficultyLevel: "easy",
			meetingPointJson: params.meetingPoint,
			itineraryJson: ["Centro histórico"],
		} as any)
		.onConflictDoNothing()

	await db.insert(Variant).values({
		id: params.variantId,
		productId: params.productId,
		kind: "tour_slot",
		name: `Salida ${params.departureTime}`,
		lifecycleState: "ready",
		salesEnabled: true,
		createdAt: new Date(),
	} as any)

	await db.insert(TourSlotProfile).values({
		variantId: params.variantId,
		departureTime: params.departureTime,
		maxPax: params.maxPax,
		languageCode: "es",
		bookingMode: "shared",
		isActive: true,
		createdAt: new Date(),
		updatedAt: new Date(),
	} as any)

	await db.insert(VariantCapacity).values({
		variantId: params.variantId,
		minOccupancy: 1,
		maxOccupancy: params.maxPax,
		maxAdults: params.maxPax,
	} as any)

	await db.insert(VariantInventoryConfig).values({
		variantId: params.variantId,
		defaultTotalUnits: params.maxPax,
		horizonDays: 365,
	} as any)

	await db.insert(RatePlan).values({
		id: params.ratePlanId,
		variantId: params.variantId,
		name: "Standard",
		isDefault: true,
		isActive: true,
		createdAt: new Date(),
	} as any)

	await assignTourRatePlanPolicies({
		ownerProviderId: providerId,
		ratePlanId: params.ratePlanId,
	})

	await db.insert(DailyInventory).values({
		id: `di_${crypto.randomUUID()}`,
		variantId: params.variantId,
		date: params.departureDate,
		totalInventory: params.maxPax,
		reservedCount: 0,
		createdAt: new Date(),
		updatedAt: new Date(),
	} as any)

	await db.insert(EffectivePricing).values({
		id: `ep_${crypto.randomUUID()}`,
		variantId: params.variantId,
		ratePlanId: params.ratePlanId,
		date: params.departureDate,
		occupancyKey,
		baseComponent: unitPrice,
		occupancyAdjustment: 0,
		ruleAdjustment: 0,
		finalBasePrice: unitPrice,
		currency: "USD",
		computedAt: new Date(),
		sourceVersion: "test",
	} as any)

	await db.insert(EffectiveAvailability).values({
		id: `ea_${crypto.randomUUID()}`,
		variantId: params.variantId,
		date: params.departureDate,
		totalUnits: params.maxPax,
		heldUnits: 0,
		bookedUnits: 0,
		availableUnits: params.maxPax,
		computedAt: new Date(),
	} as any)

	const totalGuests = params.occupancy.adults + params.occupancy.children + params.occupancy.infants
	await db.insert(SearchUnitView).values({
		id: `suv_${crypto.randomUUID()}`,
		variantId: params.variantId,
		productId: params.productId,
		ratePlanId: params.ratePlanId,
		date: params.departureDate,
		occupancyKey,
		totalGuests,
		hasAvailability: true,
		hasPrice: true,
		isAvailable: true,
		availableUnits: params.maxPax,
		pricePerNight: unitPrice,
		currency: "USD",
		primaryBlocker: null,
		minStay: 1,
		maxStay: null,
		minLeadTime: null,
		maxLeadTime: null,
		cta: false,
		ctd: false,
		computedAt: new Date(),
		sourceVersion: "test",
	} as any)
}

describe("integration/tour booking E2E (P0 1.1)", () => {
	afterEach(() => {
		vi.unstubAllEnvs()
		vi.restoreAllMocks()
		vi.useRealTimers()
	})
	async function reservationScenario(
		run: (fixture: any) => Promise<void>,
		maxPax = 2,
		operations = false,
		commercial: { providerId: string; commissionPercent: number } = {
			providerId: "prov_test",
			commissionPercent: 0,
		}
	) {
		vi.stubEnv("LOCAL_QA_AUTH_ENABLED", "false")
		vi.stubEnv("TOURS_CHECKOUT_ENABLED", "true")
		vi.stubEnv("TOURS_CHECKIN_ENABLED", "true")
		vi.stubEnv("TOURS_ROLLOUT_STAGE", "general")
		vi.stubEnv("INVENTORY_MUTATION_TIMEOUT_MS", "60000")
		vi.stubEnv("INVENTORY_RECOMPUTE_CHAIN_TIMEOUT_MS", "60000")
		const suffix = crypto.randomUUID()
		const userId = `step-three-${suffix}`,
			token = `step-three-token-${suffix}`
		const browserId = process.env.FASTT_REHEARSAL_GUEST_ID
		const guestId = browserId || userId
		const email = browserId
			? String(process.env.FASTT_REHEARSAL_GUEST_EMAIL)
			: `${userId}@fastt.test`
		const variantId = `step-three-slot-${suffix}`,
			ratePlanId = `step-three-rate-${suffix}`
		const checkIn = new Date(Date.now() + 96 * 3600000).toISOString().slice(0, 10)
		const checkOut = tourDepartureToStay(checkIn).checkOut.toISOString().slice(0, 10)
		const occupancy = { adults: 1, children: 0, infants: 0 }
		await db.insert(User).values({ id: guestId, email }).onConflictDoNothing()
		await seedTourCommercialReady({
			providerId: commercial.providerId,
			commissionPercent: commercial.commissionPercent,
			productId: `step-three-product-${suffix}`,
			geoPlaceId: `step-three-geo-${suffix}`,
			variantId,
			ratePlanId,
			departureTime: "10:00",
			maxPax,
			departureDate: checkIn,
			meetingPoint: { address: "Synthetic reservation fixture" },
			occupancy,
		})
		const hold = (rate = ratePlanId, date = checkIn) =>
			holdPost({
				request: makeAuthedJsonRequest({
					path: "/api/inventory/hold",
					token,
					body: {
						variantId,
						ratePlanId: rate,
						dateRange: {
							from: date,
							to:
								date === checkIn
									? checkOut
									: tourDepartureToStay(date).checkOut.toISOString().slice(0, 10),
						},
						rooms: 1,
						occupancyDetail: occupancy,
						sessionId: crypto.randomUUID(),
					},
				}),
			} as any)
		const confirm = (body: any) =>
			bookingConfirmPost({
				request: makeAuthedJsonRequest({
					path: "/api/booking/confirm",
					token,
					body: {
						holdId: body.holdId,
						priceQuoteId: body.priceQuote.quoteId,
						leadName: "Synthetic guest",
					},
				}),
			} as any)
		const actors: Record<string, SupabaseTestUser> = { [token]: { id: guestId, email } }
		const actorToken = (actor: string) =>
			commercial.providerId === "prov_test" ? actor : `${actor}-${suffix}`
		if (operations) {
			vi.stubEnv("FASTT_BOOKING_NOTIFICATIONS_ENABLED", "true")
			await db
				.insert(Provider)
				.values({ id: `foreign-${suffix}`, legalName: "Synthetic foreign provider" })
			for (const [actor, providerId] of [
				["owner", commercial.providerId],
				["staff", commercial.providerId],
				["foreign", `foreign-${suffix}`],
			]) {
				const id = `${actor}-${suffix}`
				actors[actorToken(actor)] = { id, email: `${id}@fastt.test` }
				await db.insert(User).values(actors[actorToken(actor)])
				await db.insert(ProviderUser).values({
					id: crypto.randomUUID(),
					providerId,
					userId: id,
					role: actor === "staff" ? "staff" : "owner",
				})
			}
		}
		const action = (route: typeof checkInPost, actor: string, body: Record<string, unknown>) =>
			route({
				request: makeAuthedJsonRequest({
					path: "/api/booking/synthetic-action",
					token: actor === "guest" ? token : actorToken(actor),
					body,
				}),
			} as any)
		const trip = (bookingId: string, owner = guestId) =>
			getGuestTripConfirmation({ repo: guestTripQueryRepository }, { bookingId, userId: owner })
		const guestCancel = (
			bookingId: string,
			body: Record<string, unknown>,
			actor = "guest",
			origin?: string
		) => {
			const request = makeAuthedJsonRequest({
				path: `/api/trips/${bookingId}/cancel`,
				token: actor === "guest" ? token : actorToken(actor),
				body,
			})
			if (origin) request.headers.set("origin", origin)
			return guestCancelPost({ request, params: { bookingId } } as any)
		}
		await withSupabaseAuthStub(actors, () =>
			run({
				hold,
				confirm,
				variantId,
				ratePlanId,
				checkIn,
				userId,
				action,
				trip,
				guestCancel,
				providerId: commercial.providerId,
			})
		)
	}

	async function adjustmentScenario(run: (context: any) => Promise<void>) {
		const providerId = `step-six-${crypto.randomUUID()}`
		await reservationScenario(
			async ({ hold, confirm, action, trip }) => {
				const confirmed = await confirm(await readJson(await hold()))
				expect(confirmed.status).toBe(200)
				const { bookingId } = await readJson(confirmed)
				vi.stubEnv("FASTT_TOUR_FINANCE_REHEARSAL_ENABLED", "true")
				const call = (body: Record<string, unknown>, actor = "owner") =>
					action(tourFinanceRehearsal, actor, { bookingId, ...body })
				expect((await action(checkInPost, "owner", { bookingId })).status).toBe(200)
				const [booking] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
				vi.useFakeTimers({ toFake: ["Date"] })
				vi.setSystemTime(new Date(`${booking.checkOutDate}T12:00:00Z`))
				expect(
					(await call({ action: "complete_service", evidenceReference: "SYNTHETIC-SERVICE" }))
						.status
				).toBe(200)
				const [line] = await db
					.select()
					.from(BookingLineItem)
					.where(eq(BookingLineItem.bookingId, bookingId))
				const record = async (
					amount: number,
					reference: string,
					status = "recorded",
					type = "refund"
				) => {
					const response = await action(recordTransaction, "owner", {
						bookingId,
						type,
						status,
						amount,
						currency: "USD",
						externalReference: reference,
						pspProvider: "synthetic-external",
						source: "operator_entry",
					})
					expect(response.status).toBe(201)
					return (await readJson(response)).transaction
				}
				const payment = await record(80, "SYNTHETIC-CAPTURE", "recorded", "capture")
				expect(
					(
						await action(recordSettlement, "owner", {
							bookingId,
							settlementReference: "SYNTHETIC-SETTLEMENT",
							amount: 80,
							currency: "USD",
							source: "operator_entry",
						})
					).status
				).toBe(201)
				const review = async () => {
					expect(
						(
							await action(reviewReconciliation, "owner", {
								bookingId,
								reviewNote: "Synthetic evidence review; no bank verification",
							})
						).status
					).toBe(200)
				}
				await review()
				const assess = {
					action: "assess",
					parts: [
						{
							id: "service",
							bookingLineItemId: line.id,
							kind: "service",
							amountMinor: 8000,
							discountMinor: 0,
						},
					],
					allocations: [
						{ transactionId: payment.id, allocations: [{ lineId: "service", amountMinor: 8000 }] },
					],
				}
				const response = await call(assess)
				expect(response.status).toBe(200)
				const original = (await readJson(response)).state
				expect((await call({ action: "document" })).status).toBe(200)
				expect(
					(
						await call({
							action: "record_collection",
							reference: "SYNTHETIC-COMMISSION",
							amountMinor: 80,
							currency: "USD",
						})
					).status
				).toBe(200)
				await run({ call, assess, original, record, review, bookingId, action, trip })
			},
			2,
			true,
			{ providerId, commissionPercent: 1 }
		)
	}

	it("step seven: integrated performed service preserves contract through collection dispute refund and adjustment", async () => {
		await adjustmentScenario(
			async ({ call, assess, original, record, review, bookingId, trip }: any) => {
				const contract = await db
					.select()
					.from(BookingLineItem)
					.where(eq(BookingLineItem.bookingId, bookingId))
				const policies = await db
					.select()
					.from(BookingPolicySnapshot)
					.where(eq(BookingPolicySnapshot.bookingId, bookingId))
				expect(original.assessment).toMatchObject({
					baseMinor: 8000,
					commissionMinor: 80,
					rateBps: 100,
				})
				expect(await trip(bookingId)).toMatchObject({
					status: "confirmed",
					operationalStatus: "checked_out",
					voucher: { status: "redeemed" },
				})
				expect(await trip(bookingId, "unrelated-traveler")).toBeNull()
				const dispute = {
					action: "open_dispute",
					reference: "INTEGRATED-INCIDENT",
					reason: "Synthetic post-service complaint",
				}
				expect((await call(dispute)).status).toBe(200)
				const refund = await record(40, "INTEGRATED-REFUND")
				const adjust = {
					...assess,
					action: "adjust",
					adjustmentReference: "INTEGRATED-ADJUSTMENT",
					expectedSourceFingerprint: original.sourceFingerprint,
					allocations: [
						...assess.allocations,
						{ transactionId: refund.id, allocations: [{ lineId: "service", amountMinor: 4000 }] },
					],
				}
				expect((await call(adjust)).status).toBe(409)
				expect(
					(
						await call({
							action: "resolve_dispute",
							reference: dispute.reference,
							decision: "upheld",
							note: "Synthetic review; external refund evidence recorded separately",
						})
					).status
				).toBe(200)
				expect((await call(adjust)).status).toBe(409)
				await review()
				const response = await call(adjust)
				expect(response.status).toBe(200)
				const final = (await readJson(response)).state
				expect(final.assessment).toEqual(original.assessment)
				expect(final.adjustments).toHaveLength(1)
				expect(final.adjustments[0]).toMatchObject({
					deltaMinor: -40,
					creditDueMinor: 40,
					transferExecuted: false,
					assessment: { baseMinor: 4000, commissionMinor: 40 },
				})
				expect((await call(adjust)).status).toBe(200)
				expect(
					(await call({ ...adjust, adjustmentReference: "FOREIGN-ATTEMPT" }, "foreign")).status
				).toBe(404)
				const [stored] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
				expect(stored).toMatchObject({
					status: "confirmed",
					totalAmount: 80,
					currency: "USD",
					operationalStatus: "checked_out",
				})
				expect((stored.lifecycleAuditJson as any).tourCommissionRehearsal.adjustments).toHaveLength(
					1
				)
				expect(
					await db.select().from(BookingLineItem).where(eq(BookingLineItem.bookingId, bookingId))
				).toEqual(contract)
				expect(
					await db
						.select()
						.from(BookingPolicySnapshot)
						.where(eq(BookingPolicySnapshot.bookingId, bookingId))
				).toEqual(policies)
				const money = await db
					.select()
					.from(PaymentTransaction)
					.where(eq(PaymentTransaction.bookingId, bookingId))
				expect(money.map((row) => [row.type, row.amount]).sort()).toEqual([
					["capture", 80],
					["refund", 40],
				])
				const notices = await db
					.select()
					.from(DomainEventOutbox)
					.where(eq(DomainEventOutbox.aggregateId, bookingId))
				expect(notices).toHaveLength(2)
				expect(notices.every((row) => (row.payloadJson as any).delivery === "logged")).toBe(true)
			}
		)
	})

	it("step seven: integrated cancelled booking releases capacity and records refund evidence without commission", async () => {
		await reservationScenario(
			async ({ hold, confirm, action, trip, guestCancel, variantId }: any) => {
				const held = await readJson(await hold())
				const response = await confirm(held)
				expect(response.status).toBe(200)
				const { bookingId } = await readJson(response)
				expect((await confirm(held)).status).toBe(200)
				const [line] = await db
					.select()
					.from(BookingLineItem)
					.where(eq(BookingLineItem.bookingId, bookingId))
				const paymentBody = {
					bookingId,
					type: "capture",
					status: "recorded",
					amount: 80,
					currency: "USD",
					externalReference: "INTEGRATED-CAPTURE",
					pspProvider: "synthetic-external",
					source: "operator_entry",
				}
				const paymentResponse = await action(recordTransaction, "owner", paymentBody)
				expect(paymentResponse.status).toBe(201)
				const payment = (await readJson(paymentResponse)).transaction
				const preview = await readJson(await guestCancel(bookingId, { preview: true }))
				expect(preview).toMatchObject({ status: "confirmed", moneyMoved: false })
				expect(preview.quote.refundAmount).toBeGreaterThan(0)
				const cancelled = await guestCancel(bookingId, { refundQuoteId: preview.quote.id })
				expect(cancelled.status).toBe(200)
				expect(await readJson(cancelled)).toMatchObject({
					status: "cancelled",
					moneyMoved: false,
					voucherStatus: "void",
				})
				expect((await guestCancel(bookingId, { refundQuoteId: preview.quote.id })).status).toBe(200)
				const refundBody = {
					...paymentBody,
					type: "refund",
					amount: preview.quote.refundAmount,
					externalReference: "INTEGRATED-CANCEL-REFUND",
				}
				const refundResponse = await action(recordTransaction, "owner", refundBody)
				expect(refundResponse.status).toBe(201)
				const refund = (await readJson(refundResponse)).transaction
				expect((await action(recordTransaction, "owner", refundBody)).status).toBe(200)
				expect(
					(
						await action(recordTransaction, "owner", {
							...refundBody,
							amount: refundBody.amount + 1,
						})
					).status
				).toBe(409)
				vi.stubEnv("FASTT_TOUR_FINANCE_REHEARSAL_ENABLED", "true")
				const assess = await action(tourFinanceRehearsal, "owner", {
					action: "assess",
					bookingId,
					parts: [
						{
							id: "service",
							bookingLineItemId: line.id,
							kind: "service",
							amountMinor: 8000,
							discountMinor: 0,
						},
					],
					allocations: [
						{ transactionId: payment.id, allocations: [{ lineId: "service", amountMinor: 8000 }] },
						{
							transactionId: refund.id,
							allocations: [
								{ lineId: "service", amountMinor: Math.round(refundBody.amount * 100) },
							],
						},
					],
				})
				expect(assess.status).toBe(409)
				expect((await readJson(assess)).error).toBe("ASSESSMENT_BLOCKED:performance_not_accredited")
				expect(await trip(bookingId)).toMatchObject({
					status: "cancelled",
					voucher: { status: "void" },
				})
				expect(
					await db.select().from(InventoryLock).where(eq(InventoryLock.bookingId, bookingId))
				).toHaveLength(0)
				const inventory = await db
					.select()
					.from(DailyInventory)
					.where(eq(DailyInventory.variantId, variantId))
				expect(inventory.every((row) => row.reservedCount === 0)).toBe(true)
				expect(
					await db.select().from(RefundLedger).where(eq(RefundLedger.bookingId, bookingId))
				).toHaveLength(1)
				expect(
					await db
						.select()
						.from(CommissionSnapshot)
						.where(eq(CommissionSnapshot.bookingId, bookingId))
				).toHaveLength(0)
				expect(
					await db
						.select()
						.from(PaymentTransaction)
						.where(eq(PaymentTransaction.bookingId, bookingId))
				).toHaveLength(2)
				expect(
					await db.select().from(BookingLineItem).where(eq(BookingLineItem.bookingId, bookingId))
				).toEqual([line])
				const notices = await db
					.select()
					.from(DomainEventOutbox)
					.where(eq(DomainEventOutbox.aggregateId, bookingId))
				expect(notices).toHaveLength(4)
				expect(notices.every((row) => (row.payloadJson as any).delivery === "logged")).toBe(true)
			},
			2,
			true,
			{ providerId: `step-seven-${crypto.randomUUID()}`, commissionPercent: 1 }
		)
	})

	it.each([40, 80])(
		"step six: F6-01 connected refund %i adjusts once and preserves original",
		async (amount) => {
			await adjustmentScenario(
				async ({ call, assess, original, record, review, bookingId }: any) => {
					const refund = await record(amount, "SYNTHETIC-REFUND")
					const command = {
						...assess,
						action: "adjust",
						adjustmentReference: "SYNTHETIC-ADJUSTMENT",
						expectedSourceFingerprint: original.sourceFingerprint,
						allocations: [
							...assess.allocations,
							{
								transactionId: refund.id,
								allocations: [{ lineId: "service", amountMinor: amount * 100 }],
							},
						],
					}
					expect((await call(command)).status).toBe(409)
					await review()
					expect((await call(command, "staff")).status).toBe(403)
					expect((await call(command, "guest")).status).toBe(404)
					expect((await call(command, "foreign")).status).toBe(404)
					const results = await Promise.all([call(command), call(command)])
					expect(results.map((r: Response) => r.status)).toEqual([200, 200])
					const result = await readJson(results[0])
					expect(result.state.assessment).toEqual(original.assessment)
					expect(result.state.adjustments).toHaveLength(1)
					expect(result.state.adjustments[0]).toMatchObject({
						deltaMinor: -amount,
						creditDueMinor: amount,
						transferExecuted: false,
						assessment: { commissionMinor: 80 - amount },
					})
					expect(
						(await call({ ...command, expectedSourceFingerprint: "0".repeat(64) })).status
					).toBe(409)
					expect((await call({ action: "document" })).status).toBe(409)
					expect(
						(
							await call({
								action: "record_collection",
								reference: "EXTRA",
								amountMinor: 1,
								currency: "USD",
							})
						).status
					).toBe(409)
					const [stored] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
					expect(
						(stored.lifecycleAuditJson as any).tourCommissionRehearsal.adjustments
					).toHaveLength(1)
					if (amount === 40) {
						const nextRefund = await record(40, "SYNTHETIC-SECOND-REFUND")
						await review()
						const next = {
							...command,
							adjustmentReference: "SYNTHETIC-SECOND-ADJUSTMENT",
							allocations: [
								...command.allocations,
								{
									transactionId: nextRefund.id,
									allocations: [{ lineId: "service", amountMinor: 4000 }],
								},
							],
						}
						expect((await call(next)).status).toBe(409)
						const response = await call({
							...next,
							expectedSourceFingerprint: result.state.adjustments[0].sourceFingerprint,
						})
						expect(response.status).toBe(200)
						const final = (await readJson(response)).state
						expect(final.assessment).toEqual(original.assessment)
						expect(final.adjustments).toHaveLength(2)
						expect(final.adjustments[0]).toEqual(result.state.adjustments[0])
						expect(final.adjustments[1]).toMatchObject({
							deltaMinor: -40,
							creditDueMinor: 80,
							assessment: { commissionMinor: 0 },
							transferExecuted: false,
						})
						expect((await call(command)).status).toBe(409)
					}
				}
			)
		}
	)

	it.each(["upheld", "dismissed"])(
		"step six: F6-03 dispute blocks and %s resolution replays without executing refund",
		async (decision) => {
			await adjustmentScenario(async ({ call, assess, original, bookingId }: any) => {
				const dispute = {
					action: "open_dispute",
					reference: "SYNTHETIC-DISPUTE",
					reason: "Synthetic disagreement",
				}
				expect(
					(
						await call({
							action: "resolve_dispute",
							reference: "MISSING",
							decision: "dismissed",
							note: "No record",
						})
					).status
				).toBe(409)
				const first = await readJson(await call(dispute))
				expect((await readJson(await call(dispute))).state.disputes).toEqual(first.state.disputes)
				expect((await call({ ...dispute, reason: "Changed reason" })).status).toBe(409)
				expect((await call({ action: "document" })).status).toBe(409)
				expect(
					(
						await call({
							...assess,
							action: "adjust",
							adjustmentReference: "DISPUTED",
							expectedSourceFingerprint: original.sourceFingerprint,
						})
					).status
				).toBe(409)
				const resolve = {
					action: "resolve_dispute",
					reference: dispute.reference,
					decision,
					note: "Synthetic review accepted; no transfer",
				}
				const resolved = await readJson(await call(resolve))
				expect(resolved.state.disputes[0]).toMatchObject({
					status: decision,
					financialEffect: "none-review-only",
				})
				expect((await readJson(await call(resolve))).state.disputes).toEqual(
					resolved.state.disputes
				)
				expect(
					(await call({ ...resolve, decision: decision === "upheld" ? "dismissed" : "upheld" }))
						.status
				).toBe(409)
				expect((await readJson(await call(dispute))).state.disputes[0].status).toBe(decision)
				const transactions = await db
					.select()
					.from(PaymentTransaction)
					.where(eq(PaymentTransaction.bookingId, bookingId))
				expect(transactions.filter((p) => p.type === "refund")).toHaveLength(0)
				expect(
					(
						await call({
							...assess,
							action: "adjust",
							adjustmentReference: "RESOLVED",
							expectedSourceFingerprint: original.sourceFingerprint,
						})
					).status
				).toBe(200)
			})
		}
	)

	it("step six: F6-02 failed refund leaves commission unchanged and pending refund blocks", async () => {
		await adjustmentScenario(async ({ call, assess, original, record, review }: any) => {
			const failed = await record(40, "SYNTHETIC-FAILED-REFUND", "failed")
			await review()
			const command = {
				...assess,
				action: "adjust",
				adjustmentReference: "FAILED-REFUND-REVIEW",
				expectedSourceFingerprint: original.sourceFingerprint,
				allocations: [
					...assess.allocations,
					{ transactionId: failed.id, allocations: [{ lineId: "service", amountMinor: 4000 }] },
				],
			}
			const result = await call(command)
			expect(result.status).toBe(200)
			const saved = (await readJson(result)).state.adjustments[0]
			expect(saved).toMatchObject({ deltaMinor: 0, creditDueMinor: 0 })
			await review()
			const replay = await call(command)
			expect(replay.status).toBe(200)
			expect((await readJson(replay)).state.adjustments).toEqual([saved])
			const pending = await record(40, "SYNTHETIC-PENDING-REFUND", "visible")
			await review()
			const blocked = await call({
				...command,
				adjustmentReference: "PENDING-REFUND-REVIEW",
				expectedSourceFingerprint: saved.sourceFingerprint,
				allocations: [
					...command.allocations,
					{ transactionId: pending.id, allocations: [{ lineId: "service", amountMinor: 4000 }] },
				],
			})
			expect(blocked.status).toBe(409)
			expect((await readJson(blocked)).error).toBe("ADJUSTMENT_BLOCKED:refund_pending")
		})
	})

	it("step six: F6-05 tour cancellation ledger is not an executed provider refund", async () => {
		await reservationScenario(
			async ({ hold, confirm, guestCancel }: any) => {
				const { bookingId } = await readJson(await confirm(await readJson(await hold())))
				const preview = await readJson(await guestCancel(bookingId, { preview: true }))
				expect(preview.quote.currency).toBe("USD")
				const result = await guestCancel(bookingId, { refundQuoteId: preview.quote.id })
				expect(result.status).toBe(200)
				expect(await readJson(result)).toMatchObject({ status: "cancelled", moneyMoved: false })
				expect((await guestCancel(bookingId, { refundQuoteId: preview.quote.id })).status).toBe(200)
				const ledger = await db
					.select()
					.from(RefundLedger)
					.where(eq(RefundLedger.bookingId, bookingId))
				expect(ledger).toHaveLength(1)
				expect(ledger[0].externalReference).toBeNull()
				expect(
					await db
						.select()
						.from(PaymentTransaction)
						.where(eq(PaymentTransaction.bookingId, bookingId))
				).toHaveLength(0)
			},
			2,
			true,
			{ providerId: `step-six-cancel-${crypto.randomUUID()}`, commissionPercent: 1 }
		)
	})

	it("step five: tour collection and reconciliation require authority and replay once", async () => {
		await reservationScenario(
			async ({ hold, confirm, action }) => {
				const { bookingId } = await readJson(await confirm(await readJson(await hold())))
				const payment = {
					bookingId,
					type: "capture",
					status: "recorded",
					amount: 80,
					currency: "USD",
					externalReference: crypto.randomUUID(),
					pspProvider: "synthetic-direct-provider",
					source: "operator_entry",
				}
				for (const [actor, status] of [
					["guest", 404],
					["foreign", 404],
					["staff", 403],
				])
					expect((await action(recordTransaction, actor, payment)).status).toBe(status)
				expect((await action(recordTransaction, "owner", payment)).status).toBe(201)
				expect((await action(recordTransaction, "owner", payment)).status).toBe(200)
				expect((await action(recordTransaction, "owner", { ...payment, amount: 81 })).status).toBe(
					409
				)
				const settlement = {
					bookingId,
					settlementReference: crypto.randomUUID(),
					amount: 80,
					currency: "USD",
					source: "operator_entry",
				}
				expect((await action(recordSettlement, "staff", settlement)).status).toBe(403)
				expect((await action(recordSettlement, "foreign", settlement)).status).toBe(404)
				expect((await action(recordSettlement, "owner", settlement)).status).toBe(201)
				expect((await action(recordSettlement, "owner", settlement)).status).toBe(200)
				expect(
					(await action(recordSettlement, "owner", { ...settlement, amount: 81 })).status
				).toBe(409)
				const url = new URL(
					`http://localhost:4321/api/internal/financial/reconciliation?bookingId=${bookingId}`
				)
				const response = await readReconciliation({
					request: new Request(url, {
						headers: { cookie: "sb-access-token=owner; sb-refresh-token=r" },
					}),
					url,
				} as any)
				expect(response.status).toBe(200)
				expect((await readJson(response)).match).toMatchObject({
					status: "matched",
					contractAmount: 80,
					paymentAmount: 80,
					settlementAmount: 80,
				})
				expect((await action(reviewReconciliation, "staff", { bookingId })).status).toBe(403)
				expect(
					(
						await action(reviewReconciliation, "owner", {
							bookingId,
							reviewNote: "Synthetic evidence, no bank verification",
						})
					).status
				).toBe(200)
				expect(
					await db
						.select()
						.from(PaymentTransaction)
						.where(eq(PaymentTransaction.bookingId, bookingId))
				).toHaveLength(1)
				expect(
					await db
						.select()
						.from(FinancialSettlementRecord)
						.where(eq(FinancialSettlementRecord.bookingId, bookingId))
				).toHaveLength(1)
				expect(
					await db
						.select()
						.from(CommissionSnapshot)
						.where(eq(CommissionSnapshot.bookingId, bookingId))
				).toHaveLength(0)
			},
			2,
			true
		)
	})

	it("step five: tour finance rejects invalid amounts and leaves currency disagreement visible", async () => {
		await reservationScenario(
			async ({ hold, confirm, action }) => {
				const { bookingId } = await readJson(await confirm(await readJson(await hold())))
				const payment = {
					bookingId,
					type: "capture",
					status: "recorded",
					amount: 80,
					currency: "BOB",
					externalReference: crypto.randomUUID(),
					pspProvider: "synthetic-direct-provider",
					source: "operator_entry",
				}
				for (const amount of [-1, 0])
					expect((await action(recordTransaction, "owner", { ...payment, amount })).status).toBe(
						400
					)
				expect(
					(await action(recordTransaction, "owner", { ...payment, currency: "INVALID" })).status
				).toBe(400)
				expect((await action(recordTransaction, "owner", payment)).status).toBe(201)
				expect(
					(
						await action(recordSettlement, "owner", {
							bookingId,
							settlementReference: crypto.randomUUID(),
							amount: 80,
							currency: "USD",
							source: "operator_entry",
						})
					).status
				).toBe(201)
				const url = new URL(
					`http://localhost:4321/api/internal/financial/reconciliation?bookingId=${bookingId}`
				)
				const response = await readReconciliation({
					request: new Request(url, {
						headers: { cookie: "sb-access-token=owner; sb-refresh-token=r" },
					}),
					url,
				} as any)
				expect((await readJson(response)).match.status).toBe("currency_mismatch")
				expect(
					await db
						.select()
						.from(CommissionSnapshot)
						.where(eq(CommissionSnapshot.bookingId, bookingId))
				).toHaveLength(0)
			},
			2,
			true
		)
	})

	it("step five: tour commission binds to frozen acceptance and rejects an absent agreement", async () => {
		await reservationScenario(
			async ({ hold, confirm }) => {
				const { bookingId } = await readJson(await confirm(await readJson(await hold())))
				const agreement = await resolveCommissionAgreementForBooking({
					providerId: "prov_test",
					bookingId,
				})
				expect(agreement).toMatchObject({
					commercialLine: "tour",
					commissionRate: 0,
					currency: "USD",
				})
				expect(agreement.agreementVersion).toMatch(/^tour:.+:v\d+:[a-f0-9]{64}$/)
				const input = {
					bookingId,
					providerId: "prov_test",
					commissionRate: 0,
					commissionAmount: 0,
					currency: "USD",
					basis: "booking_line_item_snapshot" as const,
					snapshotAt: new Date(),
				}
				const deps = {
					commissionSnapshots: commissionSnapshotRepository,
					resolveAgreement: resolveCommissionAgreementForBooking,
				}
				expect((await createCommissionSnapshotForBooking(deps, input)).created).toBe(true)
				expect((await createCommissionSnapshotForBooking(deps, input)).created).toBe(false)
				await expect(
					createCommissionSnapshotForBooking(deps, { ...input, commissionAmount: 100 })
				).rejects.toThrow("COMMISSION_AMOUNT_INVALID")
				await expect(
					createCommissionSnapshotForBooking(deps, {
						...input,
						commissionRate: 0.1,
						commissionAmount: 8,
					})
				).rejects.toThrow("COMMISSION_AGREEMENT_MISMATCH")
				const [line] = await db
					.select()
					.from(BookingLineItem)
					.where(eq(BookingLineItem.bookingId, bookingId))
				await db
					.update(BookingLineItem)
					.set({
						pricingBreakdownJson: {
							...(line.pricingBreakdownJson as any),
							commercialAgreement: null,
						},
					})
					.where(eq(BookingLineItem.id, line.id))
				expect(
					(await resolveCommissionAgreementForBooking({ providerId: "prov_test", bookingId }))
						.agreementVersion
				).toBe("undeclared")
				await expect(createCommissionSnapshotForBooking(deps, input)).rejects.toThrow(
					"COMMISSION_AGREEMENT_REQUIRED"
				)
				expect(
					await db
						.select()
						.from(CommissionSnapshot)
						.where(eq(CommissionSnapshot.bookingId, bookingId))
				).toHaveLength(1)
			},
			2,
			true
		)
	})

	it("step five: one percent persists a nonzero commission and synthetic document references without funds", async () => {
		const providerId = `one-percent-${crypto.randomUUID()}`
		await reservationScenario(
			async ({ hold, confirm, action }) => {
				const { bookingId } = await readJson(await confirm(await readJson(await hold())))
				const frozen = await resolveCommissionAgreementForBooking({ providerId, bookingId })
				expect(frozen.commissionRate).toBe(0.01)
				const [line] = await db
					.select()
					.from(BookingLineItem)
					.where(eq(BookingLineItem.bookingId, bookingId))
				const accepted = (line.pricingBreakdownJson as any).commercialAgreement
				const assessment = assessTourCommission({
					bookedAt: new Date().toISOString(),
					currency: "USD",
					breakdownComplete: true,
					lines: [{ id: line.id, kind: "service", amountMinor: 8000, discountMinor: 0 }],
					agreement: {
						id: accepted.id,
						version: accepted.version,
						hash: accepted.termsHash,
						accepted: true,
						rateBps: 100,
						currency: "USD",
						validFrom: "2020-01-01",
						validTo: "2099-12-31",
					},
					performance: { status: "completed", evidenceId: "synthetic-performance-not-bank-proof" },
					collections: [
						{
							id: "synthetic-guest-receipt",
							status: "recorded",
							currency: "USD",
							allocations: [{ lineId: line.id, amountMinor: 8000 }],
						},
					],
					refunds: [],
				})
				if (!assessment.eligible) throw Error(assessment.reason)
				expect(assessment.commissionMinor).toBe(80)
				const input = {
					providerId,
					bookingId,
					commissionRate: 0.01,
					commissionAmount: assessment.commissionMinor / 100,
					currency: "USD",
					basis: "booking_line_item_snapshot" as const,
					snapshotAt: new Date(),
				}
				const deps = {
					commissionSnapshots: commissionSnapshotRepository,
					resolveAgreement: resolveCommissionAgreementForBooking,
				}
				const concurrent = await Promise.all([
					createCommissionSnapshotForBooking(deps, input),
					createCommissionSnapshotForBooking(deps, input),
				])
				expect(concurrent.filter((row) => row.created)).toHaveLength(1)
				const saved = concurrent[0]
				expect(concurrent[1].snapshot.id).toBe(saved.snapshot.id)
				await expect(
					createCommissionSnapshotForBooking(deps, { ...input, commissionAmount: 0.79 })
				).rejects.toThrow("COMMISSION_SNAPSHOT_CONFLICT")
				expect((await createCommissionSnapshotForBooking(deps, input)).snapshot.id).toBe(
					saved.snapshot.id
				)
				const invoice = {
					providerId,
					bookingId,
					type: "invoice_reference" as const,
					referenceValue: `SYNTHETIC-NOT-FISCAL:${saved.snapshot.id}`,
					amount: 0.8,
					currency: "USD",
					source: "operator_entry" as const,
					basis: "contract_snapshot" as const,
					externalSystem: "isolated-commission-rehearsal",
					recordedAt: new Date(),
				}
				const documents = await Promise.all([
					financialReferenceRepository.createIfAbsent(invoice),
					financialReferenceRepository.createIfAbsent(invoice),
				])
				expect(documents.filter((row) => row.created)).toHaveLength(1)
				expect((await action(recordReference, "staff", invoice)).status).toBe(403)
				expect((await action(recordReference, "foreign", invoice)).status).toBe(404)
				expect((await action(recordReference, "guest", invoice)).status).toBe(404)
				expect((await action(recordReference, "owner", invoice)).status).toBe(200)
				expect((await action(recordReference, "owner", { ...invoice, amount: 9 })).status).toBe(409)
				expect((await financialReferenceRepository.createIfAbsent(invoice)).created).toBe(false)
				await expect(
					financialReferenceRepository.createIfAbsent({ ...invoice, amount: 9 })
				).rejects.toThrow("FINANCIAL_REFERENCE_CONFLICT")
				for (const part of ["first", "second"]) {
					const payment = {
						...invoice,
						type: "payment_evidence" as const,
						referenceValue: `SYNTHETIC-NOT-BANK:${saved.snapshot.id}:${part}`,
						amount: 0.4,
					}
					expect((await financialReferenceRepository.createIfAbsent(payment)).created).toBe(true)
					expect((await financialReferenceRepository.createIfAbsent(payment)).created).toBe(false)
				}
				const refs = await financialReferenceRepository.findByBookingId(bookingId)
				expect(refs).toHaveLength(3)
				expect(
					reviewTourCommissionCollection(
						assessment,
						{
							reference: invoice.referenceValue,
							agreementIdentity: assessment.agreementIdentity,
							amountMinor: 80,
							currency: "USD",
						},
						refs
							.filter((row) => row.type === "payment_evidence")
							.map((row) => ({
								reference: row.referenceValue,
								amountMinor: Math.round(Number(row.amount) * 100),
								currency: row.currency!,
								status: "recorded" as const,
							}))
					)
				).toMatchObject({
					ok: true,
					state: "fully_recorded",
					bankVerified: false,
					fiscalInvoiceVerified: false,
				})
				expect(
					refs
						.filter((row) => row.type === "payment_evidence")
						.reduce((sum, row) => sum + Number(row.amount), 0)
				).toBe(0.8)
				expect(
					await db
						.select()
						.from(PaymentTransaction)
						.where(eq(PaymentTransaction.bookingId, bookingId))
				).toHaveLength(0)
			},
			2,
			true,
			{ providerId, commissionPercent: 1 }
		)
	})

	it("step five: connected local commission workflow reads persisted evidence and completes synthetic collection", async () => {
		const providerId = `connected-finance-${crypto.randomUUID()}`
		await reservationScenario(
			async ({ hold, confirm, action }) => {
				const { bookingId } = await readJson(await confirm(await readJson(await hold())))
				const complete = {
					bookingId,
					action: "complete_service",
					evidenceReference: "SYNTHETIC-SERVICE-REPORT",
				}
				expect((await action(tourFinanceRehearsal, "owner", complete)).status).toBe(404)
				vi.stubEnv("FASTT_TOUR_FINANCE_REHEARSAL_ENABLED", "true")
				expect((await action(tourFinanceRehearsal, "staff", complete)).status).toBe(403)
				expect((await action(tourFinanceRehearsal, "guest", complete)).status).toBe(404)
				expect((await action(tourFinanceRehearsal, "foreign", complete)).status).toBe(404)
				expect((await action(tourFinanceRehearsal, "owner", complete)).status).toBe(409)
				expect((await action(checkInPost, "owner", { bookingId })).status).toBe(200)
				expect((await action(tourFinanceRehearsal, "owner", complete)).status).toBe(409)
				const [booking] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
				vi.useFakeTimers({ toFake: ["Date"] })
				vi.setSystemTime(new Date(`${booking.checkOutDate}T12:00:00Z`))
				expect((await action(tourFinanceRehearsal, "owner", complete)).status).toBe(200)
				const firstPerformance = (
					await readJson(await action(tourFinanceRehearsal, "owner", complete))
				).state.performance
				expect(
					(await readJson(await action(tourFinanceRehearsal, "owner", complete))).state.performance
				).toEqual(firstPerformance)
				expect(
					(await action(tourFinanceRehearsal, "owner", { ...complete, evidenceReference: "OTHER" }))
						.status
				).toBe(409)
				const [line] = await db
					.select()
					.from(BookingLineItem)
					.where(eq(BookingLineItem.bookingId, bookingId))
				const assess = {
					action: "assess",
					bookingId,
					parts: [
						{
							id: "service",
							bookingLineItemId: line.id,
							kind: "service",
							amountMinor: 8000,
							discountMinor: 0,
						},
					],
					allocations: [] as any[],
				}
				expect((await action(tourFinanceRehearsal, "owner", assess)).status).toBe(409)
				const receiptResponse = await action(recordTransaction, "owner", {
					bookingId,
					type: "capture",
					status: "recorded",
					amount: 80,
					currency: "USD",
					externalReference: "synthetic-guest-collection",
					pspProvider: "synthetic-external",
					source: "operator_entry",
				})
				expect(receiptResponse.status).toBe(201)
				const receipt = await readJson(receiptResponse)
				assess.allocations = [
					{
						transactionId: receipt.transaction.id,
						allocations: [{ lineId: "service", amountMinor: 8000 }],
					},
				]
				expect((await action(tourFinanceRehearsal, "owner", assess)).status).toBe(409)
				expect(
					(
						await action(recordSettlement, "owner", {
							bookingId,
							settlementReference: "synthetic-counterpart",
							amount: 80,
							currency: "USD",
							source: "operator_entry",
						})
					).status
				).toBe(201)
				expect(
					(
						await action(reviewReconciliation, "owner", {
							bookingId,
							reviewNote: "Synthetic local review, not bank proof",
						})
					).status
				).toBe(200)
				const assessmentResponse = await action(tourFinanceRehearsal, "owner", assess)
				expect(assessmentResponse.status).toBe(200)
				expect((await readJson(assessmentResponse)).state.assessment).toMatchObject({
					eligible: true,
					baseMinor: 8000,
					commissionMinor: 80,
				})
				expect(
					(
						await action(tourFinanceRehearsal, "owner", {
							...assess,
							parts: [{ ...assess.parts[0], amountMinor: 9000 }],
						})
					).status
				).toBe(409)
				const collection = {
					action: "record_collection",
					bookingId,
					reference: "SYNTHETIC-COMMISSION-RECEIPT-1",
					amountMinor: 40,
					currency: "USD",
				}
				expect((await action(tourFinanceRehearsal, "owner", collection)).status).toBe(409)
				const document = { action: "document", bookingId }
				const docResponse = await action(tourFinanceRehearsal, "owner", document)
				expect(docResponse.status).toBe(200)
				const doc = (await readJson(docResponse)).state.document
				expect(
					(await readJson(await action(tourFinanceRehearsal, "owner", document))).state.document
				).toEqual(doc)
				const partial = await action(tourFinanceRehearsal, "owner", collection)
				expect(partial.status).toBe(200)
				expect((await readJson(partial)).state.collectionReview.state).toBe("partially_recorded")
				expect(
					(await action(tourFinanceRehearsal, "owner", { ...collection, amountMinor: 41 })).status
				).toBe(409)
				expect(
					(
						await action(tourFinanceRehearsal, "owner", {
							...collection,
							reference: "OTHER-CURRENCY",
							currency: "BOB",
						})
					).status
				).toBe(409)
				const second = await action(tourFinanceRehearsal, "owner", {
					...collection,
					reference: "SYNTHETIC-COMMISSION-RECEIPT-2",
				})
				expect(second.status).toBe(200)
				const finished = await readJson(second)
				expect(finished).toMatchObject({
					syntheticOnly: true,
					bankVerified: false,
					fiscalInvoiceVerified: false,
					state: {
						collectionReview: { state: "fully_recorded", recordedMinor: 80, remainingMinor: 0 },
					},
				})
				expect(
					(await readJson(await action(tourFinanceRehearsal, "owner", collection))).state
						.collections
				).toHaveLength(2)
				expect(
					(
						await action(tourFinanceRehearsal, "owner", {
							...collection,
							reference: "OVERPAYMENT",
							amountMinor: 1,
						})
					).status
				).toBe(409)
				await db
					.update(PaymentTransaction)
					.set({ amount: 79 })
					.where(eq(PaymentTransaction.id, receipt.transaction.id))
				expect((await action(tourFinanceRehearsal, "owner", document)).status).toBe(409)
			},
			2,
			true,
			{ providerId, commissionPercent: 1 }
		)
	})

	it.skipIf(!process.env.FASTT_REHEARSAL_GUEST_ID)(
		"browser preparation: creates an owned synthetic booking for the local portal",
		async () => {
			if (!process.env.FASTT_REHEARSAL_GUEST_ID || !process.env.FASTT_REHEARSAL_BOOKING_FILE)
				throw Error("Browser preparation requires the isolated rehearsal runner")
			await reservationScenario(async ({ hold, confirm }) => {
				const response = await confirm(await readJson(await hold()))
				expect(response.status).toBe(200)
				const { bookingId } = await readJson(response)
				await waitForProductSurfaceRefreshes()
				writeFileSync(process.env.FASTT_REHEARSAL_BOOKING_FILE!, JSON.stringify({ bookingId }), {
					mode: 0o600,
				})
			})
		}
	)

	it("step four: guest cancellation previews frozen terms and rejects identity or command tampering", async () => {
		await reservationScenario(
			async ({ hold, confirm, guestCancel, trip }) => {
				const { bookingId } = await readJson(await confirm(await readJson(await hold())))
				expect((await guestCancel(bookingId, { preview: true }, "missing")).status).toBe(401)
				expect((await guestCancel(bookingId, { preview: true }, "foreign")).status).toBe(404)
				expect((await guestCancel(bookingId, { preview: true }, "owner")).status).toBe(404)
				expect(
					(await guestCancel(bookingId, { preview: true }, "guest", "https://untrusted.test"))
						.status
				).toBe(403)
				expect((await guestCancel(bookingId, {})).status).toBe(400)
				const previewResponse = await guestCancel(bookingId, {
					preview: true,
					reason: "provider_cancelled",
					cancelledAt: "2030-01-01",
					paymentTransactionId: "tampered",
				})
				expect(previewResponse.status).toBe(200)
				const preview = await readJson(previewResponse)
				expect(preview).toMatchObject({ preview: true, status: "confirmed", moneyMoved: false })
				expect(
					await db.select().from(RefundLedger).where(eq(RefundLedger.bookingId, bookingId))
				).toHaveLength(0)
				expect(await trip(bookingId)).toMatchObject({
					status: "confirmed",
					voucher: { status: "issued" },
				})
				const [quote] = await db
					.select()
					.from(RefundQuote)
					.where(eq(RefundQuote.id, preview.quote.id))
				expect(quote.reason).toBe("guest_cancelled")
				expect((await guestCancel(bookingId, { refundQuoteId: crypto.randomUUID() })).status).toBe(
					404
				)
				await db
					.update(RefundQuote)
					.set({ expiresAt: new Date(0) })
					.where(eq(RefundQuote.id, quote.id))
				expect((await guestCancel(bookingId, { refundQuoteId: quote.id })).status).toBe(409)
				await db
					.update(RefundQuote)
					.set({ expiresAt: new Date(Date.now() + 60000) })
					.where(eq(RefundQuote.id, quote.id))
				const result = await guestCancel(bookingId, {
					refundQuoteId: quote.id,
					reason: "provider_cancelled",
					externalReference: "tampered",
				})
				expect(result.status).toBe(200)
				expect(await readJson(result)).toMatchObject({
					status: "cancelled",
					moneyMoved: false,
					voucherStatus: "void",
				})
				expect((await guestCancel(bookingId, { refundQuoteId: quote.id })).status).toBe(200)
				const ledger = await db
					.select()
					.from(RefundLedger)
					.where(eq(RefundLedger.bookingId, bookingId))
				expect(ledger).toHaveLength(1)
				expect(ledger[0].externalReference).toBeNull()
			},
			2,
			true
		)
	})

	it("step four: booking notifications persist retries and never count logs as mailbox delivery", async () => {
		await reservationScenario(
			async ({ hold, confirm, guestCancel }) => {
				const send = vi
					.spyOn(emailTransport, "sendTransactionalEmail")
					.mockResolvedValue({ ok: false, provider: "log", error: "synthetic_failure" })
				const { bookingId } = await readJson(await confirm(await readJson(await hold())))
				let rows = await db
					.select()
					.from(DomainEventOutbox)
					.where(eq(DomainEventOutbox.aggregateId, bookingId))
				expect(rows).toHaveLength(2)
				expect(rows.every((row) => row.status === "pending" && row.attempts === 1)).toBe(true)
				await db
					.update(DomainEventOutbox)
					.set({ status: "processing", lockedAt: new Date(0), attempts: 1 })
					.where(eq(DomainEventOutbox.id, rows[0].id))
				await publishComplianceOutbox()
				expect(
					(
						await db
							.select()
							.from(DomainEventOutbox)
							.where(eq(DomainEventOutbox.aggregateId, bookingId))
					).every((row) => row.status === "pending" || row.status === "processing")
				).toBe(true)
				await db
					.update(DomainEventOutbox)
					.set({ availableAt: new Date(0) })
					.where(eq(DomainEventOutbox.aggregateId, bookingId))
				send.mockResolvedValue({ ok: true, provider: "log" })
				expect(await publishBookingNotifications({ bookingId })).toMatchObject({
					logged: 2,
					accepted: 0,
					failed: 0,
				})
				const preview = await readJson(await guestCancel(bookingId, { preview: true }))
				expect((await guestCancel(bookingId, { refundQuoteId: preview.quote.id })).status).toBe(200)
				const sends = send.mock.calls.length
				expect((await guestCancel(bookingId, { refundQuoteId: preview.quote.id })).status).toBe(200)
				expect(send.mock.calls.length).toBe(sends)
				rows = await db
					.select()
					.from(DomainEventOutbox)
					.where(eq(DomainEventOutbox.aggregateId, bookingId))
				expect(rows).toHaveLength(4)
				expect(
					rows.every(
						(row) => row.status === "published" && (row.payloadJson as any).delivery === "logged"
					)
				).toBe(true)
				expect(
					send.mock.calls.some(
						([mail]) => mail.tags?.kind === "booking_cancelled" && mail.tags.audience === "guest"
					)
				).toBe(true)
				expect(
					send.mock.calls.some(
						([mail]) => mail.tags?.kind === "booking_cancelled" && mail.tags.audience === "provider"
					)
				).toBe(true)
				await db
					.update(DomainEventOutbox)
					.set({ status: "processing", lockedAt: new Date(0), attempts: 5 })
					.where(eq(DomainEventOutbox.id, rows[0].id))
				await publishBookingNotifications({ bookingId })
				const [exhausted] = await db
					.select()
					.from(DomainEventOutbox)
					.where(eq(DomainEventOutbox.id, rows[0].id))
				expect(exhausted.status).toBe("failed")
				expect(exhausted.lastError).toBe("attempt_limit_after_interruption")
			},
			2,
			true
		)
	})

	it("step four: provider attendance, incident notes and voucher recovery respect ownership", async () => {
		await reservationScenario(
			async ({ hold, confirm, action, trip }) => {
				const confirmed = await readJson(await confirm(await readJson(await hold())))
				const bookingId = confirmed.bookingId
				for (const route of [checkInPost, tourOperationsPost, cancelPost]) {
					const body = { bookingId, action: "note", note: "Synthetic incident" }
					expect((await action(route, "guest", body)).status).toBe(route === cancelPost ? 403 : 401)
					expect((await action(route, "foreign", body)).status).toBe(404)
				}
				const first = await action(checkInPost, "owner", { bookingId })
				expect(first.status).toBe(200)
				const initial = await readJson(first)
				expect(initial).toMatchObject({
					operationalStatus: "checked_in",
					voucherStatus: "redeemed",
				})
				const repeated = await readJson(await action(checkInPost, "owner", { bookingId }))
				expect(repeated).toMatchObject({
					idempotent: true,
					checkedInAt: initial.checkedInAt,
					checkedInBy: initial.checkedInBy,
				})
				expect(
					(await action(tourOperationsPost, "owner", { bookingId, action: "no_show" })).status
				).toBe(409)
				expect(
					(await action(tourOperationsPost, "owner", { bookingId, action: "note", note: "  " }))
						.status
				).toBe(400)
				expect(
					(
						await action(tourOperationsPost, "owner", {
							bookingId,
							action: "note",
							note: "Synthetic incident",
						})
					).status
				).toBe(200)
				await db
					.update(BookingVoucher)
					.set({ status: "issued", redeemedAt: null })
					.where(eq(BookingVoucher.bookingId, bookingId))
				expect(await readJson(await action(checkInPost, "owner", { bookingId }))).toMatchObject({
					repaired: true,
					voucherStatus: "redeemed",
					checkedInAt: initial.checkedInAt,
				})
				const view = await trip(bookingId)
				expect(view).toMatchObject({
					status: "confirmed",
					operationalStatus: "checked_in",
					voucher: { status: "redeemed" },
				})
				expect(JSON.stringify(view)).not.toContain("Synthetic incident")
				expect(await trip(bookingId, "not-the-owner")).toBeNull()
			},
			2,
			true
		)
	})

	it("step four: no-show replay preserves the original operational evidence", async () => {
		await reservationScenario(
			async ({ hold, confirm, action, trip }) => {
				const { bookingId } = await readJson(await confirm(await readJson(await hold())))
				const body = { bookingId, action: "no_show" }
				expect((await action(tourOperationsPost, "owner", body)).status).toBe(200)
				const [original] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
				expect((await action(tourOperationsPost, "owner", body)).status).toBe(200)
				const [repeated] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
				expect(repeated.noShowAt).toEqual(original.noShowAt)
				expect(repeated.noShowBy).toEqual(original.noShowBy)
				expect(await trip(bookingId)).toMatchObject({
					operationalStatus: "no_show",
					checkedInAt: null,
					review: { eligible: false },
				})
			},
			2,
			true
		)
	})

	it.each(["guest_cancelled", "provider_cancelled"])(
		"step four: provider records %s with one cancellation effect",
		async (reason) => {
			await reservationScenario(
				async ({ hold, confirm, action, trip, variantId }) => {
					const { bookingId } = await readJson(await confirm(await readJson(await hold())))
					if (reason === "provider_cancelled")
						expect((await action(checkInPost, "owner", { bookingId })).status).toBe(200)
					const body = { bookingId, reason }
					const response = await action(cancelPost, "owner", body)
					expect(response.status).toBe(200)
					const first = await readJson(response)
					expect(first).toMatchObject({ status: "cancelled", voucherStatus: "void" })
					const [original] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
					const repeated = await readJson(await action(cancelPost, "owner", body))
					expect(repeated.ledger.id).toBe(first.ledger.id)
					expect(repeated.quote.id).toBe(first.quote.id)
					expect(
						(await action(cancelPost, "owner", { bookingId, reason: "different-reason" })).status
					).toBe(409)
					const [after] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
					expect(after.lifecycleAuditJson).toEqual(original.lifecycleAuditJson)
					expect(
						await db.select().from(InventoryLock).where(eq(InventoryLock.bookingId, bookingId))
					).toHaveLength(0)
					expect(
						await db.select().from(RefundLedger).where(eq(RefundLedger.bookingId, bookingId))
					).toHaveLength(1)
					expect(
						await db.select().from(RefundQuote).where(eq(RefundQuote.bookingId, bookingId))
					).toHaveLength(1)
					expect(
						await db
							.select()
							.from(PaymentTransaction)
							.where(eq(PaymentTransaction.bookingId, bookingId))
					).toHaveLength(0)
					expect((await action(checkInPost, "owner", { bookingId })).status).toBe(400)
					expect(
						(await action(tourOperationsPost, "owner", { bookingId, action: "no_show" })).status
					).toBe(409)
					expect(await trip(bookingId)).toMatchObject({
						status: "cancelled",
						voucher: { status: "void" },
						review: { eligible: false, reason: "cancelled" },
					})
					const [availability] = await db
						.select()
						.from(DailyInventory)
						.where(eq(DailyInventory.variantId, variantId))
					expect(availability.reservedCount).toBe(0)
					expect((await hold()).status).toBe(200)
				},
				2,
				true
			)
		}
	)

	it("step three: competing tour holds cannot oversell the last cupo", async () => {
		await reservationScenario(async ({ hold, variantId, checkIn }) => {
			const results = await Promise.all([hold(), hold()])
			expect(results.map((r) => r.status).sort()).toEqual([200, 409])
			const rows = await db
				.select()
				.from(DailyInventory)
				.where(and(eq(DailyInventory.variantId, variantId), eq(DailyInventory.date, checkIn)))
			expect(rows).toHaveLength(1)
			expect(rows[0].reservedCount).toBe(1)
			const locks = await db
				.select()
				.from(InventoryLock)
				.where(eq(InventoryLock.variantId, variantId))
			expect(locks).toHaveLength(1)
		}, 1)

		await reservationScenario(async ({ hold, variantId, ratePlanId, checkIn }) => {
			vi.stubEnv("FASTT_TOUR_INVENTORY_INCIDENTS_ENABLED", "true")
			const target = { variantId, ratePlanId, date: checkIn }
			expect(await recordMissingTourAvailability(target)).toBe(false)
			await db.delete(EffectiveAvailability).where(eq(EffectiveAvailability.variantId, variantId))
			await db.delete(SearchUnitView).where(eq(SearchUnitView.ratePlanId, ratePlanId))
			await db
				.update(DailyInventory)
				.set({ reservedCount: 3 })
				.where(eq(DailyInventory.variantId, variantId))
			expect(await recordMissingTourAvailability(target)).toBe(false)
			await db
				.update(DailyInventory)
				.set({ reservedCount: 0 })
				.where(eq(DailyInventory.variantId, variantId))
			const failures = await Promise.all(Array.from({ length: 5 }, () => hold()))
			for (const failure of failures) {
				expect(failure.status).toBe(409)
				expect(await readJson(failure)).toMatchObject({ reason: "TOUR_AVAILABILITY_UNVERIFIED" })
			}
			expect(await listTourInventoryIncidents()).toEqual([
				expect.objectContaining({ date: checkIn, attempts: 5 }),
			])
			vi.stubEnv("FASTT_TOUR_INVENTORY_INCIDENTS_ENABLED", "false")
		}, 3)

		await reservationScenario(async ({ hold, confirm, variantId }) => {
			const admission = await hold()
			expect(admission.status).toBe(200)
			const confirmation = await confirm(await readJson(admission))
			expect(confirmation.status).toBe(200)
			const { bookingId } = await readJson(confirmation)
			const [slot] = await db.select().from(Variant).where(eq(Variant.id, variantId))
			await db
				.update(Product)
				.set({ publicationState: "draft" })
				.where(eq(Product.id, slot.productId))
			const paused = await hold()
			expect(paused.status).toBeGreaterThanOrEqual(400)
			expect(paused.status).toBeLessThan(500)
			const [booking] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
			expect(booking.status).toBe("confirmed")
			await db
				.update(Product)
				.set({ publicationState: "published" })
				.where(eq(Product.id, slot.productId))
			expect((await hold()).status).toBe(200)
		})
		for (const scope of ["rate_plan", "variant"])
			await reservationScenario(
				async ({ hold, confirm, ratePlanId, variantId, checkIn, providerId }) => {
					const scopeId = scope === "variant" ? variantId : ratePlanId
					const first = await hold()
					expect(first.status).toBe(200)
					const confirmation = await confirm(await readJson(first))
					expect(confirmation.status).toBe(200)
					const { bookingId } = await readJson(confirmation)
					const form = new FormData()
					for (const [key, value] of Object.entries({
						scope,
						scopeId: String(scopeId),
						type: "stop_sell",
						startDate: String(checkIn),
						endDate: String(checkIn),
					}))
						form.set(key, value)
					await createRestrictionsSurfaceRule(providerId, form)
					const [rule] = await listCommercialSellabilityRulesForScopes({
						scopeIds: [scopeId],
						providerId,
					})
					const blocked = await hold()
					expect(blocked.status).toBeGreaterThanOrEqual(400)
					expect(blocked.status).toBeLessThan(500)
					const [booking] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
					expect(booking.status).toBe("confirmed")
					await setRestrictionsSurfaceRuleActive(providerId, rule.id, false)
					expect((await hold()).status).toBe(200)
				}
			)
		await reservationScenario(
			async ({ hold, confirm, ratePlanId, variantId, checkIn, providerId }) => {
				const alternateRate = `alternate-${crypto.randomUUID()}`
				const nextDate = tourDepartureToStay(checkIn).checkOut.toISOString().slice(0, 10)
				await db
					.insert(RatePlan)
					.values({ id: alternateRate, variantId, name: "Alternative", isActive: true })
				await assignTourRatePlanPolicies({ ownerProviderId: providerId, ratePlanId: alternateRate })
				const [pricing] = await db
					.select()
					.from(EffectivePricing)
					.where(eq(EffectivePricing.ratePlanId, ratePlanId))
				const [inventory] = await db
					.select()
					.from(DailyInventory)
					.where(eq(DailyInventory.variantId, variantId))
				await db
					.insert(DailyInventory)
					.values({ ...inventory, id: crypto.randomUUID(), date: nextDate })
				const [availability] = await db
					.select()
					.from(EffectiveAvailability)
					.where(eq(EffectiveAvailability.variantId, variantId))
				await db
					.insert(EffectiveAvailability)
					.values({ ...availability, id: crypto.randomUUID(), date: nextDate })
				const [offer] = await db
					.select()
					.from(SearchUnitView)
					.where(eq(SearchUnitView.ratePlanId, ratePlanId))
				for (const [rate, date] of [
					[alternateRate, checkIn],
					[ratePlanId, nextDate],
					[alternateRate, nextDate],
				]) {
					await db
						.insert(EffectivePricing)
						.values({ ...pricing, id: crypto.randomUUID(), ratePlanId: rate, date })
					await db
						.insert(SearchUnitView)
						.values({ ...offer, id: crypto.randomUUID(), ratePlanId: rate, date })
				}
				const first = await hold()
				expect(first.status).toBe(200)
				const confirmation = await confirm(await readJson(first))
				expect(confirmation.status).toBe(200)
				const { bookingId } = await readJson(confirmation)
				for (const rate of [ratePlanId, alternateRate]) {
					const form = new FormData()
					for (const [key, value] of Object.entries({
						scope: "rate_plan",
						scopeId: String(rate),
						type: "stop_sell",
						startDate: String(checkIn),
						endDate: String(checkIn),
					}))
						form.set(key, value)
					await createRestrictionsSurfaceRule(providerId, form)
				}
				const projection = () =>
					db
						.select()
						.from(EffectiveRestriction)
						.where(
							and(
								eq(EffectiveRestriction.variantId, variantId),
								eq(EffectiveRestriction.date, checkIn)
							)
						)
				expect((await projection()).map((row) => row.stopSell)).toEqual([true, true])
				for (const rate of [ratePlanId, alternateRate]) {
					const blocked = await hold(rate)
					expect(blocked.status).toBeGreaterThanOrEqual(400)
					expect(blocked.status).toBeLessThan(500)
					const open = await hold(rate, nextDate)
					expect(open.status, await open.text()).toBe(200)
				}
				const rules = await listCommercialSellabilityRulesForScopes({
					scopeIds: [ratePlanId, alternateRate],
					providerId,
				})
				expect(rules).toHaveLength(2)
				for (const rule of rules) await setRestrictionsSurfaceRuleActive(providerId, rule.id, false)
				expect((await projection()).map((row) => row.stopSell)).toEqual([false, false])
				for (const rate of [ratePlanId, alternateRate]) expect((await hold(rate)).status).toBe(200)
				const [booking] = await db.select().from(Booking).where(eq(Booking.id, bookingId))
				expect(booking.status).toBe("confirmed")
			},
			3
		)
	}, 120_000)

	it("step three: expired tour hold rejects confirmation and releases cupo once", async () => {
		await reservationScenario(async ({ hold, confirm, variantId, checkIn }) => {
			const response = await hold()
			expect(response.status).toBe(200)
			const body = await readJson(response)
			await db
				.update(InventoryLock)
				.set({ expiresAt: new Date(Date.now() - 60_000) })
				.where(eq(InventoryLock.holdId, body.holdId))
			const rejected = await confirm(body)
			expect(rejected.status).toBe(409)
			expect(await readJson(rejected)).toMatchObject({ error: "HOLD_EXPIRED" })
			const first = await releaseExpiredHolds(
				{ repo: inventoryHoldRepository },
				{ now: new Date() }
			)
			expect(first.releasedHolds).toBe(1)
			const second = await releaseExpiredHolds(
				{ repo: inventoryHoldRepository },
				{ now: new Date() }
			)
			expect(second.releasedHolds).toBe(0)
			const [inventory] = await db
				.select()
				.from(DailyInventory)
				.where(and(eq(DailyInventory.variantId, variantId), eq(DailyInventory.date, checkIn)))
			expect(inventory.reservedCount).toBe(0)
			expect(
				await db.select().from(InventoryLock).where(eq(InventoryLock.holdId, body.holdId))
			).toHaveLength(0)
			const replacement = await hold()
			expect(replacement.status).toBe(200)
		})
	}, 120_000)

	it("step three: expiry racing confirmation cannot book or double-release an expired tour", async () => {
		await reservationScenario(async ({ hold, confirm, variantId, checkIn }) => {
			const response = await hold()
			expect(response.status).toBe(200)
			const body = await readJson(response)
			await db
				.update(InventoryLock)
				.set({ expiresAt: new Date(Date.now() - 60_000) })
				.where(eq(InventoryLock.holdId, body.holdId))
			const [confirmation, released] = await Promise.all([
				confirm(body),
				releaseExpiredHolds({ repo: inventoryHoldRepository }, { now: new Date() }),
			])
			expect(confirmation.status).toBe(409)
			expect(["HOLD_EXPIRED", "HOLD_NOT_FOUND"]).toContain((await readJson(confirmation)).error)
			expect(released.releasedHolds).toBe(1)
			const [inventory] = await db
				.select()
				.from(DailyInventory)
				.where(and(eq(DailyInventory.variantId, variantId), eq(DailyInventory.date, checkIn)))
			expect(inventory.reservedCount).toBe(0)
			expect(
				await db.select().from(BookingLineItem).where(eq(BookingLineItem.variantId, variantId))
			).toHaveLength(0)
			expect(
				(await releaseExpiredHolds({ repo: inventoryHoldRepository }, { now: new Date() }))
					.releasedHolds
			).toBe(0)
		})
	}, 120_000)

	it("step three: tour confirmation freezes terms and a lost-response retry has one effect", async () => {
		await reservationScenario(async ({ hold, confirm, variantId, ratePlanId }) => {
			const response = await hold()
			expect(response.status).toBe(200)
			const body = await readJson(response)
			const [before] = await db.select().from(Hold).where(eq(Hold.id, body.holdId))
			const frozen = before.commercialSnapshotJson as any
			expect(frozen.priceQuote.currency).toBe("USD")
			await db
				.update(EffectivePricing)
				.set({ finalBasePrice: 999, currency: "BOB" })
				.where(eq(EffectivePricing.variantId, variantId))
			const changed = await createPolicyCapa6({
				ownerProviderId: "prov_test",
				category: "Cancellation",
				description: "Changed after hold - synthetic",
				cancellationTiers: [
					{
						daysBeforeArrival: 0,
						hoursBeforeDeparture: 0,
						penaltyType: "percentage",
						penaltyAmount: 50,
					},
				],
			} as any)
			await replacePolicyAssignmentCapa6({
				policyId: changed.policyId,
				scope: "rate_plan",
				scopeId: ratePlanId,
				channel: "web",
			})
			const wrongQuote = {
				...body,
				priceQuote: { ...body.priceQuote, quoteId: `pq_${"0".repeat(32)}` },
			}
			const invalid = await confirm(wrongQuote)
			expect(invalid.status).toBe(409)
			expect(await readJson(invalid)).toMatchObject({ error: "PRICE_QUOTE_MISMATCH" })
			// The caller discards the first response, then retries the same confirmed hold.
			const first = await confirm(body)
			expect(first.status).toBe(200)
			const firstResult = await readJson(first)
			const retried = await confirm(body)
			expect(retried.status).toBe(200)
			expect((await readJson(retried)).bookingId).toBe(firstResult.bookingId)
			const [after] = await db.select().from(Hold).where(eq(Hold.id, body.holdId))
			expect(after.commercialSnapshotJson).toEqual(frozen)
			const bookings = await db.select().from(Booking).where(eq(Booking.id, firstResult.bookingId))
			expect(bookings).toHaveLength(1)
			expect(Number(bookings[0].totalAmount)).toBe(frozen.priceQuote.totalAmount)
			expect(bookings[0].currency).toBe("USD")
			const lines = await db
				.select()
				.from(BookingLineItem)
				.where(eq(BookingLineItem.variantId, variantId))
			expect(lines).toHaveLength(1)
			expect((lines[0].pricingBreakdownJson as any).priceQuote).toEqual(frozen.priceQuote)
			const policies = await db
				.select()
				.from(BookingPolicySnapshot)
				.where(eq(BookingPolicySnapshot.bookingId, firstResult.bookingId))
			const cancellation = policies.find(
				(p) => p.category === (before.policySnapshotJson as any).cancellation.category
			)
			expect(cancellation?.policySnapshotJson).toEqual(
				(before.policySnapshotJson as any).cancellation
			)
			expect(cancellation?.policyId).not.toBe(changed.policyId)
			expect(
				await db
					.select()
					.from(PaymentTransaction)
					.where(eq(PaymentTransaction.bookingId, firstResult.bookingId))
			).toHaveLength(0)
			const locks = await db
				.select()
				.from(InventoryLock)
				.where(eq(InventoryLock.holdId, body.holdId))
			expect(locks).toHaveLength(1)
			expect(locks[0].bookingId).toBe(firstResult.bookingId)
		})
	}, 120_000)
	it.each(["identity", "collection"] as const)(
		"rejects changed agreement %s without replacing the persisted hold terms",
		async (change) => {
			vi.stubEnv("LOCAL_QA_AUTH_ENABLED", "false")
			vi.stubEnv("TOURS_CHECKOUT_ENABLED", "true")
			vi.stubEnv("TOURS_ROLLOUT_STAGE", "general")
			const suffix = crypto.randomUUID()
			const userId = `agreement-change-${suffix}`,
				email = `${userId}@fastt.test`,
				token = `token-${suffix}`
			const variantId = `agreement-change-slot-${suffix}`,
				ratePlanId = `agreement-change-rate-${suffix}`
			const checkIn = new Date(Date.now() + 72 * 3600000).toISOString().slice(0, 10)
			const checkOut = tourDepartureToStay(checkIn).checkOut.toISOString().slice(0, 10)
			const occupancy = { adults: 1, children: 0, infants: 0 }
			await db.insert(User).values({ id: userId, email })
			await seedTourCommercialReady({
				productId: `agreement-change-product-${suffix}`,
				geoPlaceId: `agreement-change-geo-${suffix}`,
				variantId,
				ratePlanId,
				departureTime: "10:00",
				maxPax: 5,
				departureDate: checkIn,
				meetingPoint: { address: "Synthetic test meeting point" },
				occupancy,
			})
			const [tax] = await db
				.select()
				.from(ProviderTaxConfiguration)
				.where(eq(ProviderTaxConfiguration.providerId, "prov_test"))
			await withSupabaseAuthStub({ [token]: { id: userId, email } }, async () => {
				const hold = () =>
					holdPost({
						request: makeAuthedJsonRequest({
							path: "/api/inventory/hold",
							token,
							body: {
								variantId,
								ratePlanId,
								dateRange: { from: checkIn, to: checkOut },
								rooms: 1,
								occupancyDetail: occupancy,
								sessionId: crypto.randomUUID(),
							},
						}),
					} as any)
				const response = await hold()
				expect(response.status).toBe(200)
				const body = await readJson(response)
				const [before] = await db.select().from(Hold).where(eq(Hold.id, body.holdId))
				expect((before.commercialSnapshotJson as any).commercialAgreement).toBeTruthy()
				try {
					if (change === "identity") {
						await db
							.update(ProviderTaxConfiguration)
							.set({ businessRegistrationNumber: `changed-${suffix}` })
							.where(eq(ProviderTaxConfiguration.providerId, "prov_test"))
					} else {
						await db
							.update(ProviderCommercialLine)
							.set({ collectionModel: "undecided" })
							.where(
								and(
									eq(ProviderCommercialLine.providerId, "prov_test"),
									eq(ProviderCommercialLine.line, "tour")
								)
							)
					}
					const blocked = await hold()
					expect(blocked.status).toBe(409)
					expect(await readJson(blocked)).toMatchObject({ error: "experience_unavailable" })
					const confirmed = await bookingConfirmPost({
						request: makeAuthedJsonRequest({
							path: "/api/booking/confirm",
							token,
							body: {
								holdId: body.holdId,
								priceQuoteId: body.priceQuote.quoteId,
								leadName: "Synthetic guest",
							},
						}),
					} as any)
					expect(confirmed.status).toBe(409)
					expect(await readJson(confirmed)).toMatchObject({ error: "COMMERCIAL_AGREEMENT_CHANGED" })
					const [after] = await db.select().from(Hold).where(eq(Hold.id, body.holdId))
					expect(after.commercialSnapshotJson).toEqual(before.commercialSnapshotJson)
				} finally {
					await db
						.update(ProviderCommercialLine)
						.set({ collectionModel: "property_collect" })
						.where(
							and(
								eq(ProviderCommercialLine.providerId, "prov_test"),
								eq(ProviderCommercialLine.line, "tour")
							)
						)
					await db
						.update(ProviderTaxConfiguration)
						.set({ businessRegistrationNumber: tax.businessRegistrationNumber })
						.where(eq(ProviderTaxConfiguration.providerId, "prov_test"))
				}
			})
		},
		120_000
	)
	it.each([
		{ name: "keeps booking available without agreement schema when off", activate: false },
		{
			name: "honors a pre-release hold across activation and snapshots the next hold",
			activate: true,
		},
	])(
		"$name",
		async ({ activate }) => {
			vi.stubEnv("LOCAL_QA_AUTH_ENABLED", "false")
			vi.stubEnv("TOURS_CHECKOUT_ENABLED", "true")
			vi.stubEnv("TOURS_ROLLOUT_STAGE", "general")
			vi.stubEnv("INVENTORY_MUTATION_TIMEOUT_MS", "60000")
			vi.stubEnv("INVENTORY_RECOMPUTE_CHAIN_TIMEOUT_MS", "60000")
			vi.stubEnv("FASTT_TOUR_AGREEMENT_MODE", "off")
			const suffix = crypto.randomUUID()
			const userId = `transition-${suffix}`
			const email = `${userId}@fastt.test`
			const token = `transition-token-${suffix}`
			const variantId = `transition-slot-${suffix}`
			const ratePlanId = `transition-rate-${suffix}`
			const checkIn = new Date(Date.now() + 48 * 3600000).toISOString().slice(0, 10)
			const stay = tourDepartureToStay(checkIn)
			const checkOut = stay.checkOut.toISOString().slice(0, 10)
			const occupancy = { adults: 1, children: 0, infants: 0 }
			await db.insert(User).values({ id: userId, email })
			await seedTourCommercialReady({
				productId: `transition-product-${suffix}`,
				geoPlaceId: `transition-geo-${suffix}`,
				variantId,
				ratePlanId,
				departureTime: "09:00",
				maxPax: 10,
				departureDate: checkIn,
				meetingPoint: { address: "Fixture meeting point" },
				occupancy,
				agreementRelease: activate,
			})
			await withSupabaseAuthStub({ [token]: { id: userId, email } }, async () => {
				const hold = () =>
					holdPost({
						request: makeAuthedJsonRequest({
							path: "/api/inventory/hold",
							token,
							body: {
								variantId,
								ratePlanId,
								dateRange: { from: checkIn, to: checkOut },
								rooms: 1,
								occupancyDetail: occupancy,
								sessionId: crypto.randomUUID(),
							},
						}),
					} as any)
				vi.stubEnv("FASTT_TOUR_AGREEMENT_MODE", "off")
				const legacyResponse = await hold()
				expect(legacyResponse.status).toBe(200)
				const legacy = await readJson(legacyResponse)
				const [storedLegacy] = await db.select().from(Hold).where(eq(Hold.id, legacy.holdId))
				expect((storedLegacy.commercialSnapshotJson as any).commercialAgreement).toBeUndefined()
				if (activate) vi.stubEnv("FASTT_TOUR_AGREEMENT_MODE", "enforce")
				const confirmed = await bookingConfirmPost({
					request: makeAuthedJsonRequest({
						path: "/api/booking/confirm",
						token,
						body: {
							holdId: legacy.holdId,
							priceQuoteId: legacy.priceQuote.quoteId,
							leadName: "Fixture guest",
						},
					}),
				} as any)
				expect(confirmed.status).toBe(200)
				const booking = await readJson(confirmed)
				const [line] = await db
					.select()
					.from(BookingLineItem)
					.where(eq(BookingLineItem.bookingId, booking.bookingId))
				expect((line.pricingBreakdownJson as any).commercialAgreement).toBeNull()
				if (!activate) return
				const newResponse = await hold()
				expect(newResponse.status).toBe(200)
				const created = await readJson(newResponse)
				const [storedNew] = await db.select().from(Hold).where(eq(Hold.id, created.holdId))
				expect((storedNew.commercialSnapshotJson as any).commercialAgreement).toMatchObject({
					termsHash: expect.stringMatching(/^[a-f0-9]{64}$/),
					version: expect.any(Number),
				})
			})
		},
		120_000
	)
	it("runs real search → hold → confirm with independent cupo per salida", async () => {
		process.env.INVENTORY_MUTATION_TIMEOUT_MS = "60000"
		process.env.INVENTORY_RECOMPUTE_CHAIN_TIMEOUT_MS = "60000"
		// Hold pricing lives in L1 when Redis is unavailable; keep it past slow recompute.
		process.env.FASTT_CACHE_L1_TTL_SECONDS = "900"
		process.env.LOCAL_QA_AUTH_ENABLED = "false"
		process.env.TOURS_CHECKOUT_ENABLED = "true"
		// The checkout switch is deliberately evaluated through the rollout gate too.
		// A certification run opts into the general cohort explicitly.
		process.env.TOURS_ROLLOUT_STAGE = "general"
		process.env.TOURS_REFUND_HOURS_ENABLED = "true"
		process.env.TOURS_CHECKIN_ENABLED = "true"
		process.env.TOURS_PUBLIC_SEARCH_ENABLED = "true"
		const suffix = crypto.randomUUID()
		const token = `t_tour_e2e_${suffix}`
		const userId = `u_tour_e2e_${suffix}`
		const email = `tour-e2e-${suffix}@example.com`
		const productId = `prod_tour_${suffix}`
		const geoPlaceId = `dest_tour_${suffix}`
		const morningId = `var_tour_am_${suffix}`
		const afternoonId = `var_tour_pm_${suffix}`
		const morningRp = `rp_tour_am_${suffix}`
		const afternoonRp = `rp_tour_pm_${suffix}`
		const departure = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString().slice(0, 10)
		const stay = tourDepartureToStay(departure)
		const checkIn = stay.checkIn.toISOString().slice(0, 10)
		const checkOut = stay.checkOut.toISOString().slice(0, 10)
		expect(stay.nights).toBe(1)

		const maxPax = 10
		const adults = 2
		const children = 1
		const infants = 0
		const rooms = adults + children
		const occupancy = { adults, children, infants }
		const meetingPoint = {
			address: "Plaza Murillo",
			instructions: "Esperar junto a la catedral con chaleco naranja.",
		}

		await db
			.insert(User)
			.values({
				id: userId,
				email,
				firstName: "Ana",
				lastName: "Tour",
			} as any)
			.onConflictDoNothing()

		await seedTourCommercialReady({
			productId,
			geoPlaceId,
			variantId: morningId,
			ratePlanId: morningRp,
			departureTime: "09:00",
			maxPax,
			departureDate: checkIn,
			meetingPoint,
			occupancy,
		})
		await seedTourCommercialReady({
			productId,
			geoPlaceId,
			variantId: afternoonId,
			ratePlanId: afternoonRp,
			departureTime: "15:30",
			maxPax,
			departureDate: checkIn,
			meetingPoint,
			occupancy,
		})

		await db.insert(TourDepartureInstance).values({
			id: crypto.randomUUID(),
			providerId: "prov_test",
			variantId: morningId,
			date: checkIn,
			departureTimeOverride: "10:00",
		})

		const offers = await searchOffers({
			productId,
			checkIn: stay.checkIn,
			checkOut: stay.checkOut,
			adults,
			children,
			rooms,
			currency: "USD",
		})
		const offerVariantIds = offers.map((offer) => String(offer.variantId)).sort()
		expect(offerVariantIds).toEqual([afternoonId, morningId].sort())
		expect(
			offers.every((offer) =>
				(Array.isArray(offer.ratePlans) ? offer.ratePlans : []).some(
					(plan: any) => Number(plan?.finalPrice ?? plan?.basePrice ?? 0) > 0
				)
			)
		).toBe(true)

		await withSupabaseAuthStub({ [token]: { id: userId, email } }, async () => {
			const holdRes = await holdPost({
				request: makeAuthedJsonRequest({
					path: "/api/inventory/hold",
					token,
					body: {
						variantId: morningId,
						ratePlanId: morningRp,
						dateRange: { from: checkIn, to: checkOut },
						rooms,
						occupancyDetail: occupancy,
					},
				}),
			} as any)
			const holdBody = (await readJson(holdRes)) as any
			if (holdRes.status !== 200) {
				throw new Error(`hold failed: ${JSON.stringify(holdBody)}`)
			}
			const holdId = String(holdBody?.holdId ?? "")
			const priceQuoteId = String(holdBody?.priceQuote?.quoteId ?? "")
			expect(holdId.length).toBeGreaterThan(0)
			expect(priceQuoteId).toMatch(/^pq_[a-f0-9]{32}$/)

			const confirmRes = await bookingConfirmPost({
				request: makeAuthedJsonRequest({
					path: "/api/booking/confirm",
					token,
					body: { holdId, priceQuoteId, leadName: "Tour Guest" },
				}),
			} as any)
			const confirmBody = (await readJson(confirmRes)) as any
			if (confirmRes.status !== 200) {
				throw new Error(`confirm failed: ${JSON.stringify(confirmBody)}`)
			}
			const bookingId = String(confirmBody?.bookingId ?? "")
			expect(bookingId.length).toBeGreaterThan(0)

			const morningInv = await db
				.select({
					reservedCount: DailyInventory.reservedCount,
					totalInventory: DailyInventory.totalInventory,
				})
				.from(DailyInventory)
				.where(and(eq(DailyInventory.variantId, morningId), eq(DailyInventory.date, checkIn)))
				.then((rows) => rows[0])
			expect(Number(morningInv?.reservedCount)).toBe(rooms)
			expect(Number(morningInv?.totalInventory)).toBe(maxPax)

			const afternoonInv = await db
				.select({
					reservedCount: DailyInventory.reservedCount,
					totalInventory: DailyInventory.totalInventory,
				})
				.from(DailyInventory)
				.where(and(eq(DailyInventory.variantId, afternoonId), eq(DailyInventory.date, checkIn)))
				.then((rows) => rows[0])
			expect(Number(afternoonInv?.reservedCount)).toBe(0)
			expect(Number(afternoonInv?.totalInventory)).toBe(maxPax)

			const booking = await db
				.select()
				.from(Booking)
				.where(eq(Booking.id, bookingId))
				.then((rows) => rows[0])
			expect(booking).toBeTruthy()
			expect((booking?.guestExpectationsSnapshotJson as any)?.experienceClassification).toEqual({
				version: "experience_classification_v1",
				format: "guided_tour",
				contractVersion: 1,
			})
			expect(String(booking?.status)).toBe("confirmed")
			const paymentEvidence = await db
				.select({ id: PaymentTransaction.id })
				.from(PaymentTransaction)
				.where(eq(PaymentTransaction.bookingId, bookingId))
			expect(paymentEvidence).toHaveLength(0)
			expect(String(booking?.userId)).toBe(userId)
			expect(Number(booking?.numAdults)).toBe(adults)
			expect(Number(booking?.numChildren)).toBe(children)

			const contact = (booking?.guestContactSnapshotJson ?? {}) as Record<string, unknown>
			expect(contact.meetingPoint).toMatchObject(meetingPoint)
			expect(String(contact.departureTime ?? "")).toBe("10:00")

			const lineItems = await db
				.select()
				.from(BookingLineItem)
				.where(eq(BookingLineItem.bookingId, bookingId))
			expect(lineItems).toHaveLength(1)
			expect(String(lineItems[0]?.variantId)).toBe(morningId)
			expect(Number(lineItems[0]?.adults)).toBe(adults)
			expect(Number(lineItems[0]?.children)).toBe(children)
			expect((lineItems[0]?.pricingBreakdownJson as any)?.commercialAgreement).toMatchObject({
				version: expect.any(Number),
				termsHash: expect.stringMatching(/^[a-f0-9]{64}$/),
				collectionModel: "property_collect",
				commissionPercent: 0,
				currency: "USD",
			})

			const voucher = await db
				.select()
				.from(BookingVoucher)
				.where(eq(BookingVoucher.bookingId, bookingId))
				.then((rows) => rows[0])
			expect(voucher).toBeTruthy()
			expect(String(voucher?.status)).toBe("issued")
			expect(String(voucher?.code ?? "")).toMatch(/^FT-/)
			expect(voucher?.instructionsJson).toMatchObject({
				departureDate: checkIn,
				departureTime: "10:00",
				participants: occupancy,
			})

			const postConfirmOffers = await searchOffers({
				productId,
				checkIn: stay.checkIn,
				checkOut: stay.checkOut,
				adults,
				children,
				rooms,
				currency: "USD",
			})
			const remainingMorningOffer = postConfirmOffers.find(
				(offer) => String(offer.variantId) === morningId
			)
			expect(remainingMorningOffer).toBeTruthy()
			expect(
				(Array.isArray(remainingMorningOffer?.ratePlans)
					? remainingMorningOffer.ratePlans
					: []
				).some((plan: any) => Number(plan?.finalPrice ?? plan?.basePrice ?? 0) > 0)
			).toBe(true)
		})
	}, 120_000)
})
