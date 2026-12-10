import type { APIRoute } from "astro"
import { getUserFromRequest } from "@/lib/auth/getUserFromRequest"
import { executeBookingCancellation } from "@/lib/booking/executeBookingCancellation"
import { and, Booking, db, eq, Product, RatePlan, Variant } from "@/shared/infrastructure/db/compat"
import { isTourProductType } from "@/lib/catalog/productVerticalRegistry"

export const POST: APIRoute = async ({ request, params }) => {
	const origin = request.headers.get("origin")
	if (
		(origin && origin !== new URL(request.url).origin) ||
		request.headers.get("sec-fetch-site") === "cross-site"
	)
		return Response.json({ error: "forbidden_origin" }, { status: 403 })
	const user = await getUserFromRequest(request)
	if (!user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 })
	const [booking] = await db
		.select({
			providerId: Booking.providerId,
			status: Booking.status,
			checkedInAt: Booking.checkedInAt,
			operationalStatus: Booking.operationalStatus,
			productType: Product.productType,
		})
		.from(Booking)
		.innerJoin(RatePlan, eq(RatePlan.id, Booking.ratePlanId))
		.innerJoin(Variant, eq(Variant.id, RatePlan.variantId))
		.innerJoin(Product, eq(Product.id, Variant.productId))
		.where(and(eq(Booking.id, String(params.bookingId ?? "")), eq(Booking.userId, user.id)))
	if (!booking || !isTourProductType(booking.productType))
		return Response.json({ error: "Not found" }, { status: 404 })
	if (
		!["confirmed", "cancelled"].includes(String(booking.status)) ||
		booking.checkedInAt ||
		booking.operationalStatus === "no_show"
	)
		return Response.json({ error: "booking_not_eligible_for_guest_cancellation" }, { status: 409 })
	const body = await request.json().catch(() => null)
	if (!body || typeof body !== "object")
		return Response.json({ error: "validation_error" }, { status: 400 })
	const command = new Request(request.url, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			bookingId: params.bookingId,
			preview: body.preview === true,
			refundQuoteId: body.refundQuoteId,
		}),
	})
	const response = await executeBookingCancellation(command, {
		user,
		providerId: booking.providerId,
		actor: "guest",
	})
	const result = await response.json()
	if (!response.ok) return Response.json({ error: result.error }, { status: response.status })
	return Response.json({
		bookingId: params.bookingId,
		preview: result.preview === true,
		status: result.status ?? booking.status,
		voucherStatus: result.voucherStatus,
		quote: result.quote
			? {
					id: result.quote.id,
					refundAmount: result.quote.refundAmount,
					currency: result.quote.currency,
					expiresAt: result.quote.expiresAt,
				}
			: null,
		moneyMoved: false,
		notification: result.notification,
	})
}
