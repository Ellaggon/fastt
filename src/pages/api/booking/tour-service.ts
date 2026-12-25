import type { APIRoute } from "astro"
import { z } from "zod"
import { getUserFromRequest } from "@/lib/auth/getUserFromRequest"
import { getProviderIdFromRequest } from "@/lib/auth/getProviderIdFromRequest"
import { tourServiceRecord, tourRecordsEnabled } from "@/lib/tours/service-records"

const command = z
	.object({
		bookingId: z.string().uuid(),
		statement: z.enum(["reported", "confirmed", "disputed"]),
	})
	.strict()
export const POST: APIRoute = async ({ request }) => {
	const url = new URL(request.url)
	if (!tourRecordsEnabled()) return new Response(null, { status: 404 })
	if (
		request.headers.get("origin") !== url.origin ||
		request.headers.get("content-type")?.split(";")[0] !== "application/json"
	)
		return new Response(null, { status: 403 })
	const user = await getUserFromRequest(request)
	if (!user?.id) return new Response(null, { status: 401 })
	const parsed = command.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return new Response(null, { status: 400 })
	const { bookingId, statement } = parsed.data
	const providerId = statement === "reported" ? await getProviderIdFromRequest(request, user) : null
	if (statement === "reported" && !providerId) return new Response(null, { status: 403 })
	const result = await tourServiceRecord(
		bookingId,
		{ userId: user.id, providerId, host: url.host },
		statement
	)
	if (!result) return new Response(null, { status: 404 })
	return Response.json(result, { status: "conflict" in result ? 409 : 200 })
}
