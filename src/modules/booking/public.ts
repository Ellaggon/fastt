// Public API for the booking module.
// External consumers MUST import from "@/modules/booking/public".
export { bookingNotificationRows } from "./infrastructure/booking-notification-outbox"

export * from "./application/use-cases/snapshot-policies-for-booking"
export * from "./application/use-cases/get-policies-for-booking"
export * from "./application/use-cases/create-booking-from-hold"
export * from "./application/use-cases/build-booking-receipt"
export * from "./application/use-cases/build-booking-fiscal-document"
export * from "./application/use-cases/get-guest-trip-confirmation"
export * from "./application/errors/bookingValidationError"
export * from "./application/errors/bookingPolicySnapshotMissingError"
export * from "./application/ports/BookingPolicySnapshotRepositoryPort"
export * from "./application/ports/GuestTripQueryRepositoryPort"
export {
	BookingOperationsQueryRepository,
	bookingOperationsQueryRepository,
	deriveBookingLifecycle,
} from "./infrastructure/repositories/BookingOperationsQueryRepository"
export type { BookingLifecycleState } from "./infrastructure/repositories/BookingOperationsQueryRepository"
