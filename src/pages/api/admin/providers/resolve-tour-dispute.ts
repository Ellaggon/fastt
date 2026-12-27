import type { APIRoute } from "astro"
import { requireInternalPermission } from "@/lib/auth/internal-authorization"
import { requireRecentInternalAuthentication } from "@/lib/auth/internal-step-up"
import { tourRecordsEnabled } from "@/lib/tours/service-records"
import { resolutionCommand, resolveServiceDispute } from "@/lib/tours/resolve-service-dispute"

export const POST: APIRoute = async ({ request }) => {
	if (!tourRecordsEnabled()) return new Response(null, { status: 404 })
	if (
		request.headers.get("origin") !== new URL(request.url).origin ||
		request.headers.get("content-type")?.split(";")[0] !== "application/json"
	)
		return new Response(null, { status: 403 })
	const parsed = resolutionCommand.safeParse(await request.json().catch(() => null))
	if (!parsed.success) return new Response(null, { status: 400 })
	try {
		const scope = { type: "provider" as const, id: parsed.data.providerId }
		await requireInternalPermission(request, "internal.admin.access")
		await requireInternalPermission(request, "provider.compliance.read", scope)
		await requireInternalPermission(request, "sensitive_data.reveal", scope)
		const principal = await requireInternalPermission(
			request,
			"case.decision.approve_high_risk",
			scope
		)
		await requireRecentInternalAuthentication({ request, user: principal.user })
		const result = await resolveServiceDispute(parsed.data, principal.user.id)
		return Response.json(
			{ result },
			{
				status:
					result === "not_found"
						? 404
						: result === "conflict_of_interest"
							? 403
							: result === "conflict"
								? 409
								: 200,
			}
		)
	} catch (error) {
		if (error instanceof Response) return error
		throw error
	}
}
