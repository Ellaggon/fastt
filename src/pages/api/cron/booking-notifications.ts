import type { APIRoute } from "astro"
import { verifyCronAuthorization } from "@/lib/provider-external-calendar-scheduler"
import { publishBookingNotifications } from "@/lib/email/bookingNotifications"

export const prerender = false
export const maxDuration = 60
export const GET: APIRoute = async ({ request }) => {
	const auth = verifyCronAuthorization(request.headers.get("authorization"))
	if (auth !== "authorized")
		return Response.json(
			{ error: auth === "misconfigured" ? "cron_secret_not_configured" : "unauthorized" },
			{ status: auth === "misconfigured" ? 503 : 401 }
		)
	if (process.env.FASTT_BOOKING_NOTIFICATION_SCHEDULER_ENABLED !== "true")
		return Response.json({ disabled: true }, { headers: { "Cache-Control": "no-store" } })
	try {
		return Response.json(await publishBookingNotifications(), {
			headers: { "Cache-Control": "no-store" },
		})
	} catch {
		return Response.json({ error: "booking_notifications_failed" }, { status: 500 })
	}
}
