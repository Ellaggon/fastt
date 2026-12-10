export type BookingNotificationEvent = "confirmed" | "cancelled"

/** Insert these rows in the same transaction as the booking transition. */
export function bookingNotificationRows(bookingId: string, event: BookingNotificationEvent) {
	if (process.env.FASTT_BOOKING_NOTIFICATIONS_ENABLED !== "true") return []
	return (["guest", "provider"] as const).map((audience) => ({
		id: crypto.randomUUID(),
		eventType: `booking.${event}`,
		aggregateType: "BookingNotification",
		aggregateId: bookingId,
		dedupeKey: `booking-email:${bookingId}:${event}:${audience}`,
		payloadJson: { bookingId, event, audience },
	}))
}
