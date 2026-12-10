import type { APIRoute } from "astro"
import { requireProvider } from "@/lib/auth/requireProvider"
import { executeBookingCancellation } from "@/lib/booking/executeBookingCancellation"

export const POST: APIRoute = async ({ request }) => {
	try {
		return await executeBookingCancellation(request, {
			...(await requireProvider(request)),
			actor: "provider",
		})
	} catch (error) {
		if (error instanceof Response) return error
		return Response.json({ error: "internal_error" }, { status: 500 })
	}
}
