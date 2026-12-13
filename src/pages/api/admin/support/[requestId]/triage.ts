import type { APIRoute } from "astro"
import { requireInternalPermission } from "@/lib/auth/internal-authorization"
import {
	findInternalSupportRequest,
	parseSupportKey,
	parseSupportInboxFilter,
	parseSupportInboxPage,
	ProviderSupportError,
} from "@/lib/provider-support"
import {
	changeSupportTriage,
	parseTriageCommand,
	parseTriageRevision,
	supportTriageEnabled,
} from "@/lib/provider-support-triage"

export const POST: APIRoute = async ({ request, params }) => {
	if (!supportTriageEnabled()) return Response.json({ error: "not_found" }, { status: 404 })
	const url = new URL(request.url)
	if (
		(request.headers.get("origin") && request.headers.get("origin") !== url.origin) ||
		request.headers.get("sec-fetch-site") === "cross-site"
	)
		return Response.json({ error: "invalid_origin" }, { status: 403 })
	const requestId = String(params.requestId ?? "")
	let returnStatus = "all"
	let returnPage = 1
	try {
		await requireInternalPermission(request, "provider.compliance.read")
		const thread = await findInternalSupportRequest(requestId)
		if (!thread) return Response.json({ error: "not_found" }, { status: 404 })
		const actor = await requireInternalPermission(request, "case.assign", {
			type: "provider",
			id: thread.providerId,
		})
		const form = await request.formData()
		returnStatus = parseSupportInboxFilter(form.get("returnStatus"))
		returnPage = parseSupportInboxPage(form.get("returnPage"))
		const result = await changeSupportTriage({
			requestId,
			actorUserId: actor.user.id,
			requestKey: parseSupportKey(form.get("requestKey")),
			expectedRevision: parseTriageRevision(form.get("revision")),
			command: parseTriageCommand(form.get("command"), form.get("priority"), form.get("bookingId")),
		})
		if ((request.headers.get("accept") ?? "").includes("text/html")) {
			const target = new URL("/admin/support", url)
			target.searchParams.set("status", returnStatus)
			target.searchParams.set("page", String(returnPage))
			target.searchParams.set("request", requestId)
			target.searchParams.set("result", "triaged")
			return Response.redirect(target, 303)
		}
		return Response.json({ ok: true, triage: result }, { headers: { "Cache-Control": "no-store" } })
	} catch (error) {
		if (error instanceof Response) return error
		if (error instanceof ProviderSupportError) {
			if ((request.headers.get("accept") ?? "").includes("text/html")) {
				const target = new URL("/admin/support", url)
				target.searchParams.set("status", returnStatus)
				target.searchParams.set("page", String(returnPage))
				target.searchParams.set("request", requestId)
				target.searchParams.set("error", error.code)
				return Response.redirect(target, 303)
			}
			return Response.json({ error: error.code }, { status: error.status })
		}
		return Response.json({ error: "triage_unavailable" }, { status: 503 })
	}
}
