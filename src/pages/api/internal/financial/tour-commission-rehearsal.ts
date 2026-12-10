import type { APIRoute } from "astro"
import { ZodError } from "zod"
import {
	runTourFinanceRehearsal,
	tourFinanceRehearsalCommand,
	tourFinanceRehearsalEnabled,
} from "@/lib/financial/tourCommissionRehearsal"
import { requireFinancialManager } from "./_stage2"

export const POST: APIRoute = async ({ request }) => {
	if (!tourFinanceRehearsalEnabled(request))
		return Response.json({ error: "not_found" }, { status: 404 })
	const origin = request.headers.get("origin")
	if (origin && origin !== new URL(request.url).origin)
		return Response.json({ error: "forbidden_origin" }, { status: 403 })
	const auth = await requireFinancialManager(request)
	if (!auth.ok) return auth.response
	try {
		const command = tourFinanceRehearsalCommand.parse(await request.json())
		return Response.json(
			await runTourFinanceRehearsal(command, { providerId: auth.providerId, userId: auth.user.id })
		)
	} catch (error) {
		if (error instanceof ZodError || error instanceof SyntaxError)
			return Response.json({ error: "validation_error" }, { status: 400 })
		const message = error instanceof Error ? error.message : "unknown"
		if (message === "NOT_FOUND") return Response.json({ error: "not_found" }, { status: 404 })
		const safe =
			/^(PERFORMANCE_|BREAKDOWN_|AGREEMENT_|ALLOCATION_|ASSESSMENT_|RECONCILIATION_|COLLECTION_|MONEY_|ADJUSTMENT_|DISPUTE_)/.test(
				message
			)
		return Response.json(
			{ error: safe ? message : "tour_finance_rehearsal_failed" },
			{ status: safe ? 409 : 500 }
		)
	}
}
