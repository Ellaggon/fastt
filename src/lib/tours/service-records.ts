import { tourReputation, type TourOutcome } from "@/modules/catalog/public"
import { isTourProductType } from "@/lib/catalog/productVerticalRegistry"
import { toursCheckinEnabled } from "./tourObservability"
import {
	and,
	eq,
	db,
	Booking,
	RatePlan,
	Variant,
	Product,
	ProductGeoPlace,
	GeoPlace,
	ProviderUser,
	TourServiceEvent as Event,
	TourResourceAssignment as Assignment,
	TourOperationalResource as Resource,
} from "@/shared/infrastructure/db/compat"

export const tourRecordsEnabled = () => process.env.FASTT_TOUR_SERVICE_RECORDS_ENABLED === "true"

type Viewer = { userId: string; providerId: string | null; host: string }
export type Statement = "reported" | "confirmed" | "disputed"

// Lock the booking to serialize retries, guest responses and cancellations.
// This ledger never writes checkout, finance, reviews or admission.
export async function tourServiceRecord(bookingId: string, viewer: Viewer, statement?: Statement) {
	if (!tourRecordsEnabled()) return null
	return db.transaction(async (tx) => {
		const [row] = await tx
			.select({
				providerId: Booking.providerId,
				userId: Booking.userId,
				status: Booking.status,
				noShowAt: Booking.noShowAt,
				checkedInAt: Booking.checkedInAt,
				checkedInBy: Booking.checkedInBy,
				date: Booking.checkInDate,
				endDate: Booking.checkOutDate,
				variantId: Variant.id,
				type: Product.productType,
			})
			.from(Booking)
			.innerJoin(RatePlan, eq(RatePlan.id, Booking.ratePlanId))
			.innerJoin(Variant, eq(Variant.id, RatePlan.variantId))
			.innerJoin(
				Product,
				and(eq(Product.id, Variant.productId), eq(Product.providerId, Booking.providerId))
			)
			.innerJoin(
				ProductGeoPlace,
				and(
					eq(ProductGeoPlace.productId, Product.id),
					eq(ProductGeoPlace.isPrimary, true),
					eq(ProductGeoPlace.role, "primary_discovery")
				)
			)
			.innerJoin(
				GeoPlace,
				and(eq(GeoPlace.id, ProductGeoPlace.placeId), eq(GeoPlace.countryCode, "BO"))
			)
			.where(
				and(
					eq(Booking.id, bookingId),
					viewer.providerId
						? eq(Booking.providerId, viewer.providerId)
						: eq(Booking.userId, viewer.userId)
				)
			)
			.for(statement ? "update" : "share", { of: Booking })
		if (
			!row ||
			!row.userId ||
			!isTourProductType(row.type) ||
			!toursCheckinEnabled({ providerId: row.providerId, host: viewer.host })
		)
			return null
		const [member] = await tx
			.select({ role: ProviderUser.role })
			.from(ProviderUser)
			.where(
				and(eq(ProviderUser.userId, viewer.userId), eq(ProviderUser.providerId, row.providerId))
			)
		if (
			viewer.providerId
				? !member || !["owner", "admin"].includes(member.role) || row.userId === viewer.userId
				: member || row.checkedInBy === viewer.userId
		)
			return null
		if (
			row.status !== "confirmed" ||
			!row.checkedInAt ||
			row.noShowAt ||
			row.checkedInAt > new Date()
		)
			return null
		const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/La_Paz" }).format(
			new Date()
		)
		if (row.date >= today || row.endDate > today) return null
		const events = await tx
			.select()
			.from(Event)
			.where(and(eq(Event.bookingId, bookingId), eq(Event.providerId, row.providerId)))
		const report = events.find((e) => e.kind === "reported")
		const resolution = events.find((e) => e.kind === "resolved")
		const status = resolution
			? "resolved"
			: events.some((e) => e.kind === "disputed")
				? "disputed"
				: events.some((e) => e.kind === "confirmed")
					? "confirmed"
					: report
						? "reported"
						: "unreported"
		if (!statement) return { status, decision: resolution?.decision }
		if (resolution) return { status, conflict: true }
		if (
			Boolean(viewer.providerId) !== (statement === "reported") ||
			report?.actorUserId === row.userId
		)
			return null
		if (events.some((e) => e.kind === statement)) return { status, idempotent: true }
		if (statement !== "reported" && (!report || status === "disputed"))
			return { status, conflict: true }
		const guides = await tx
			.select({ id: Resource.id, userId: Resource.userId })
			.from(Assignment)
			.innerJoin(
				Resource,
				and(
					eq(Resource.id, Assignment.resourceId),
					eq(Resource.providerId, row.providerId),
					eq(Resource.type, "guide")
				)
			)
			.where(
				and(
					eq(Assignment.providerId, row.providerId),
					eq(Assignment.variantId, row.variantId),
					eq(Assignment.date, row.date),
					eq(Assignment.status, "assigned")
				)
			)
		if (guides.some((g) => g.userId === row.userId)) return null
		await tx.insert(Event).values({
			id: crypto.randomUUID(),
			bookingId,
			providerId: row.providerId,
			actorUserId: viewer.userId,
			kind: statement,
			departureId: report?.departureId ?? JSON.stringify([row.variantId, row.date]),
			serviceAt: report?.serviceAt ?? row.checkedInAt,
			assignedGuideIds: report?.assignedGuideIds ?? guides.map((g) => g.id),
		})
		return { status: statement, idempotent: false }
	})
}

export async function readTourRecordSummary(providerId: string) {
	const rows = await db
		.select({
			event: Event,
			status: Booking.status,
			checkedInAt: Booking.checkedInAt,
			checkedOutAt: Booking.checkedOutAt,
			noShowAt: Booking.noShowAt,
			userId: Booking.userId,
		})
		.from(Event)
		.innerJoin(
			Booking,
			and(eq(Booking.id, Event.bookingId), eq(Booking.providerId, Event.providerId))
		)
		.where(eq(Event.providerId, providerId))
	const byBooking = new Map<string, typeof rows>()
	for (const row of rows) {
		const id = row.event.bookingId
		const group = byBooking.get(id) ?? []
		group.push(row)
		byBooking.set(id, group)
	}
	const outcomes: TourOutcome[] = []
	const openDisputes: { bookingId: string; disputeId: string; openedAt: Date }[] = []
	for (const [bookingId, group] of byBooking) {
		const report = group.find((r) => r.event.kind === "reported")
		if (!report) continue
		const { event, status, checkedInAt, noShowAt, userId } = report
		const dispute = group.find((r) => r.event.kind === "disputed")?.event
		const resolved =
			dispute &&
			group.find((r) => r.event.kind === "resolved" && r.event.disputeId === dispute.id)?.event
		const decision = resolved?.decision
		const resolution =
			decision === "completed" || decision === "excluded" || decision === "provider_failure"
				? decision
				: undefined
		if (dispute && !resolution)
			openDisputes.push({ bookingId, disputeId: dispute.id, openedAt: dispute.createdAt })
		const confirmation = group.find(
			(r) =>
				r.event.kind === "confirmed" &&
				r.event.actorUserId === userId &&
				userId !== event.actorUserId
		)
		// Assignment alone cannot establish which guide actually served the guest.
		outcomes.push({
			bookingId,
			providerId,
			guideIds: [],
			departureId: event.departureId,
			serviceAt: event.serviceAt,
			booking: { status, checkedInAt, noShowAt, checkedOutAt: report.checkedOutAt },
			report: {
				reference: event.id,
				reportedAt: event.createdAt,
				independentlyVerified: resolution === "completed" || Boolean(confirmation),
			},
			disputed: Boolean(dispute && !resolution),
			resolution,
			failure:
				resolution === "provider_failure" && resolved
					? { actor: { role: "provider", id: providerId }, decisionRef: resolved.id }
					: null,
		})
	}
	const metrics = tourReputation(outcomes, { role: "provider", id: providerId }, new Date())
	const disputed = outcomes.filter((o) => o.disputed).length
	const recent = rows
		.map(({ event }) => ({
			ref: event.id,
			decision: event.decision,
			reason: event.reason,
			evidenceRef: event.evidenceRef,
			kind: event.kind,
			at: event.createdAt,
			bookingId: event.bookingId,
		}))
		.sort((a, b) => +b.at - +a.at)
		.slice(0, 20)
	return {
		...metrics,
		openDisputes,
		disputed,
		awaiting: metrics.history.pending - disputed,
		recent,
	}
}
