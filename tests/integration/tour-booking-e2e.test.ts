import { afterEach, expect, it, vi } from "vitest"
import { describePostgres as describe } from "../setup/postgres-suite"

import {
	and,
	Booking,
	BookingLineItem,
	BookingVoucher,
	db,
	DailyInventory,
	ProductGeoPlace,
	EffectiveAvailability,
	EffectivePricing,
	Hold,
	eq,
	PaymentTransaction,
	Product,
	Provider,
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
import { searchOffers } from "@/container"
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
	afterEach(() => vi.unstubAllEnvs())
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
