import { z } from "zod"
import {
	db,
	and,
	eq,
	Booking,
	ProviderUser,
	TourServiceEvent as Event,
	TourOperationalResource,
} from "@/shared/infrastructure/db/compat"
export const resolutionCommand = z
	.object({
		providerId: z.string().trim().min(1).max(200),
		bookingId: z.string().uuid(),
		disputeId: z.string().uuid(),
		decision: z.enum(["completed", "excluded", "provider_failure"]),
		reason: z.string().trim().min(12).max(800),
		evidenceRef: z
			.string()
			.trim()
			.regex(/^[a-zA-Z0-9._:/-]{3,160}$/),
	})
	.strict()

// Caller enforces scoped internal authority and recent MFA. Recheck conflicts under the same lock as traveler statements.
export async function resolveServiceDispute(
	input: z.infer<typeof resolutionCommand>,
	actorUserId: string
) {
	const { bookingId, providerId, disputeId, decision, reason, evidenceRef } =
		resolutionCommand.parse(input)
	return db.transaction(async (tx) => {
		const [booking] = await tx
			.select()
			.from(Booking)
			.where(and(eq(Booking.id, bookingId), eq(Booking.providerId, providerId)))
			.for("update")
		if (!booking) return "not_found"
		const events = await tx
			.select()
			.from(Event)
			.where(and(eq(Event.providerId, providerId), eq(Event.bookingId, bookingId)))
		const dispute = events.find((e) => e.kind === "disputed" && e.id === disputeId)
		if (!dispute || !events.some((e) => e.kind === "reported")) return "not_found"
		const prior = events.find((e) => e.kind === "resolved")
		if (
			!actorUserId ||
			booking.userId === actorUserId ||
			booking.checkedInBy === actorUserId ||
			events.some((e) => e.kind !== "resolved" && e.actorUserId === actorUserId)
		)
			return "conflict_of_interest"
		const [member] = await tx
			.select({ id: ProviderUser.id })
			.from(ProviderUser)
			.where(and(eq(ProviderUser.providerId, providerId), eq(ProviderUser.userId, actorUserId)))
		const [resource] = await tx
			.select({ id: TourOperationalResource.id })
			.from(TourOperationalResource)
			.where(
				and(
					eq(TourOperationalResource.providerId, providerId),
					eq(TourOperationalResource.userId, actorUserId)
				)
			)
		if (member || resource) return "conflict_of_interest"
		if (prior)
			return prior.actorUserId === actorUserId &&
				prior.decision === decision &&
				prior.reason === reason &&
				prior.evidenceRef === evidenceRef
				? "replayed"
				: "conflict"
		if (
			decision !== "excluded" &&
			(booking.status !== "confirmed" ||
				!booking.checkedInAt ||
				booking.noShowAt ||
				booking.userId !== dispute.actorUserId)
		)
			return "conflict"
		await tx.insert(Event).values({
			id: crypto.randomUUID(),
			bookingId,
			providerId,
			kind: "resolved",
			actorUserId,
			decision,
			reason,
			evidenceRef,
			disputeId,
			serviceAt: dispute.serviceAt,
			departureId: dispute.departureId,
			assignedGuideIds: dispute.assignedGuideIds,
		})
		return "resolved"
	})
}
