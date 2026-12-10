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
import { GET as readReconciliation } from "@/pages/api/internal/financial/reconciliation"
import { POST as reviewReconciliation } from "@/pages/api/internal/financial/reconciliation-matches/review"
import { resolveCommissionAgreementForBooking } from "@/lib/financial/resolveCommissionAgreementForBooking"
import { createCommissionSnapshotForBooking } from "@/modules/financial/public"
import { commissionSnapshotRepository } from "@/container/financial.container"
import { guestTripQueryRepository } from "@/container/booking.container"
import { getGuestTripConfirmation } from "@/modules/booking/application/use-cases/get-guest-trip-confirmation"
import { searchOffers, inventoryHoldRepository } from "@/container"
import { releaseExpiredHolds } from "@/modules/inventory/public"
import { createPolicyCapa6, replacePolicyAssignmentCapa6 } from "@/modules/policies/public"
import { tourDepartureToStay } from "@/lib/tours/tourSemantics"
import { assignTourRatePlanPolicies } from "../test-support/tour-policy-fixture"
import { buildOccupancyKey } from "@/shared/domain/occupancy"
import { markProductPublished } from "../test-support/catalog-db-test-data"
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
}) {
	const unitPrice = params.unitPrice ?? 80
	const occupancyKey = buildOccupancyKey(params.occupancy)

	await db
		.insert(Provider)
		.values({ id: "prov_test", legalName: "Provider prov_test" })
		.onConflictDoNothing()
	if (params.agreementRelease !== false) await ensureTourCommercialAgreementFixture("prov_test")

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
			providerId: "prov_test",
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
		ownerProviderId: "prov_test",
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
	})
	async function reservationScenario(
		run: (fixture: any) => Promise<void>,
		maxPax = 2,
		operations = false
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
		if (operations) {
			vi.stubEnv("FASTT_BOOKING_NOTIFICATIONS_ENABLED", "true")
			await db
				.insert(Provider)
				.values({ id: `foreign-${suffix}`, legalName: "Synthetic foreign provider" })
			for (const [actor, providerId] of [
				["owner", "prov_test"],
				["staff", "prov_test"],
				["foreign", `foreign-${suffix}`],
			]) {
				const id = `${actor}-${suffix}`
				actors[actor] = { id, email: `${id}@fastt.test` }
				await db.insert(User).values(actors[actor])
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
					token: actor === "guest" ? token : actor,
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
				token: actor === "guest" ? token : actor,
				body,
			})
			if (origin) request.headers.set("origin", origin)
			return guestCancelPost({ request, params: { bookingId } } as any)
		}
		await withSupabaseAuthStub(actors, () =>
			run({ hold, confirm, variantId, ratePlanId, checkIn, userId, action, trip, guestCancel })
		)
	}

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

	it.skipIf(!process.env.FASTT_REHEARSAL_GUEST_ID)(
		"browser preparation: creates an owned synthetic booking for the local portal",
		async () => {
			if (!process.env.FASTT_REHEARSAL_GUEST_ID || !process.env.FASTT_REHEARSAL_BOOKING_FILE)
				throw Error("Browser preparation requires the isolated rehearsal runner")
			await reservationScenario(async ({ hold, confirm }) => {
				const response = await confirm(await readJson(await hold()))
				expect(response.status).toBe(200)
				const { bookingId } = await readJson(response)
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
			expect(String(contact.departureTime ?? "")).toBe("09:00")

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
				departureTime: "09:00",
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
