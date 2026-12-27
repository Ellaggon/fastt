import { createHash, timingSafeEqual } from "node:crypto"

export function isPrivateHostingEvaluation(): boolean {
	return (
		process.env.FASTT_HOSTING_EVALUATION_READ_ONLY === "true" &&
		process.env.FASTT_DATA_ENV === "staging"
	)
}

export function hostingEvaluationAccessResponse(request: Request): Response | null {
	if (!isPrivateHostingEvaluation() && process.env.FASTT_WORKERS_PROFILE !== "rehearsal")
		return null
	const password = process.env.FASTT_HOSTING_EVALUATION_PASSWORD ?? ""
	const headers = { "Cache-Control": "private, no-store" }
	if (password.length < 32) return new Response("Evaluation unavailable", { status: 503, headers })
	const expected = `Basic ${Buffer.from(`fastt-evaluation:${password}`).toString("base64")}`
	const digest = (value: string) => createHash("sha256").update(value).digest()
	if (timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(expected)))
		return null
	return new Response("Private evaluation", {
		status: 401,
		headers: { ...headers, "WWW-Authenticate": 'Basic realm="Fastt evaluation", charset="UTF-8"' },
	})
}

export function isLightweightHostingEvaluation(request: Request): boolean {
	const host = new URL(request.url).hostname
	return (
		isPrivateHostingEvaluation() &&
		(host.endsWith("--fastt-netlify-evaluation.netlify.app") ||
			host === "fastt-workers-evaluation.ellaggon.workers.dev")
	)
}

/** HTTP write pause for a hosting evaluation, not a database read-only role. */
export function hostingEvaluationResponse(request: Request): Response | null {
	if (process.env.FASTT_HOSTING_EVALUATION_READ_ONLY !== "true") return null
	const { pathname } = new URL(request.url)
	const sessionAction =
		request.method === "POST" && ["/api/auth/signin", "/api/auth/logout"].includes(pathname)
	const safeMethod = ["GET", "HEAD", "OPTIONS"].includes(request.method)
	if ((safeMethod && !pathname.startsWith("/api/cron/")) || sessionAction) return null
	return Response.json(
		{
			error: "hosting_evaluation_read_only",
			message: "Esta evaluación permite navegar, pero no guardar cambios.",
		},
		{ status: 403, headers: { "Cache-Control": "no-store" } }
	)
}
