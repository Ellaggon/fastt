import { z } from "zod"
import {
	and,
	Booking,
	db,
	DomainEventOutbox,
	eq,
	isNull,
	lt,
	lte,
	or,
	ProviderUser,
	sql,
	User,
} from "@/shared/infrastructure/db/compat"
import { sendTransactionalEmail } from "./sendTransactionalEmail"

const payloadSchema = z.object({
	bookingId: z.string().uuid(),
	event: z.enum(["confirmed", "cancelled"]),
	audience: z.enum(["guest", "provider"]),
})

/** Durable at-least-once delivery; a transport acceptance is not mailbox delivery. */
export async function publishBookingNotifications(
	options: {
		limit?: number
		bookingId?: string
		send?: typeof sendTransactionalEmail
	} = {}
) {
	if (process.env.FASTT_BOOKING_NOTIFICATIONS_ENABLED !== "true")
		return { disabled: true, accepted: 0, failed: 0, logged: 0 }
	const now = new Date(),
		stale = new Date(now.getTime() - 5 * 60_000)
	await db
		.update(DomainEventOutbox)
		.set({
			status: "failed",
			lastError: "attempt_limit_after_interruption",
			lockedAt: null,
			lockedBy: null,
		})
		.where(
			and(
				eq(DomainEventOutbox.aggregateType, "BookingNotification"),
				eq(DomainEventOutbox.status, "processing"),
				sql`${DomainEventOutbox.attempts} >= 5`,
				lt(DomainEventOutbox.lockedAt, stale),
				options.bookingId ? eq(DomainEventOutbox.aggregateId, options.bookingId) : undefined
			)
		)
	const eligible = and(
		eq(DomainEventOutbox.aggregateType, "BookingNotification"),
		lt(DomainEventOutbox.attempts, 5),
		or(
			and(eq(DomainEventOutbox.status, "pending"), lte(DomainEventOutbox.availableAt, now)),
			and(
				eq(DomainEventOutbox.status, "processing"),
				or(lt(DomainEventOutbox.lockedAt, stale), isNull(DomainEventOutbox.lockedAt))
			)
		),
		options.bookingId ? eq(DomainEventOutbox.aggregateId, options.bookingId) : undefined
	)
	const candidates = await db
		.select({ id: DomainEventOutbox.id })
		.from(DomainEventOutbox)
		.where(eligible)
		.orderBy(DomainEventOutbox.createdAt, DomainEventOutbox.id)
		.limit(Math.min(3, Math.max(1, options.limit ?? 3)))
	const summary = { disabled: false, accepted: 0, failed: 0, logged: 0 }
	for (const candidate of candidates) {
		const claim = crypto.randomUUID()
		const [row] = await db
			.update(DomainEventOutbox)
			.set({
				status: "processing",
				lockedAt: now,
				lockedBy: claim,
				attempts: sql`${DomainEventOutbox.attempts} + 1`,
			})
			.where(and(eq(DomainEventOutbox.id, candidate.id), eligible))
			.returning()
		if (!row) continue
		try {
			const payload = payloadSchema.parse(row.payloadJson)
			const [booking] = await db
				.select({
					userId: Booking.userId,
					providerId: Booking.providerId,
					status: Booking.status,
					email: Booking.guestEmailSnapshot,
				})
				.from(Booking)
				.where(eq(Booking.id, payload.bookingId))
			if (!booking) throw Error("booking_missing")
			if (payload.event === "confirmed" && booking.status === "cancelled") {
				await db
					.update(DomainEventOutbox)
					.set({
						status: "published",
						publishedAt: new Date(),
						lockedAt: null,
						lockedBy: null,
						lastError: "superseded_by_cancellation",
						payloadJson: { ...payload, delivery: "suppressed" },
					})
					.where(and(eq(DomainEventOutbox.id, row.id), eq(DomainEventOutbox.lockedBy, claim)))
				continue
			}
			let recipient = booking.email
			if (payload.audience === "provider") {
				const [owner] = await db
					.select({ email: User.email })
					.from(ProviderUser)
					.innerJoin(User, eq(User.id, ProviderUser.userId))
					.where(
						and(eq(ProviderUser.providerId, booking.providerId), eq(ProviderUser.role, "owner"))
					)
					.orderBy(User.id)
					.limit(1)
				recipient = owner?.email ?? null
			}
			if (!z.email().safeParse(recipient).success) throw Error("recipient_missing")
			const path =
				payload.audience === "guest"
					? `/trips/${payload.bookingId}`
					: `/booking/${payload.bookingId}`
			const result = await (options.send ?? sendTransactionalEmail)({
				to: recipient!,
				subject:
					payload.event === "confirmed" ? "Fastt: reserva confirmada" : "Fastt: reserva cancelada",
				text: `${payload.event === "confirmed" ? "La reserva esta confirmada. Consulta el voucher, la salida y el punto de encuentro en Fastt." : "La reserva fue cancelada. El voucher ya no es valido. Las condiciones contratadas se mantienen; este aviso no confirma una devolucion de dinero."}\nReferencia: ${payload.bookingId}\nConsulta en Fastt: ${path}`,
				tags: { kind: `booking_${payload.event}`, audience: payload.audience },
			})
			if (!result.ok) throw Error("mail_transport_failed")
			await db
				.update(DomainEventOutbox)
				.set({
					status: "published",
					publishedAt: new Date(),
					lockedAt: null,
					lockedBy: null,
					lastError: null,
					payloadJson: {
						...payload,
						delivery: result.provider === "log" ? "logged" : "accepted",
						transport: result.provider,
						messageId: result.id ?? null,
					},
				})
				.where(and(eq(DomainEventOutbox.id, row.id), eq(DomainEventOutbox.lockedBy, claim)))
			if (result.provider === "log") summary.logged++
			else summary.accepted++
		} catch (error) {
			const code =
				error instanceof Error && ["booking_missing", "recipient_missing"].includes(error.message)
					? error.message
					: "mail_transport_failed"
			await db
				.update(DomainEventOutbox)
				.set({
					status: row.attempts >= 5 ? "failed" : "pending",
					lastError: code,
					availableAt: new Date(Date.now() + 30_000 * 2 ** (row.attempts - 1)),
					lockedAt: null,
					lockedBy: null,
				})
				.where(and(eq(DomainEventOutbox.id, row.id), eq(DomainEventOutbox.lockedBy, claim)))
			summary.failed++
		}
	}
	return summary
}
