// Only this reviewed isolated deployment is allowed; new deployments require review.
export const previewOrigin = "https://fastt-1vmalg5ml-ellaggons-projects.vercel.app"
export const betaOrigin = "https://fastt-five.vercel.app"

export function schedulerConfig(env) {
	if (env.ENABLED !== "true") return null
	const production = env.TARGET_ENVIRONMENT === "production"
	const origin = production ? betaOrigin : previewOrigin
	if (env.APP_ORIGIN !== origin) throw Error("scheduler_target_origin_required")
	if (production && (env.VERCEL_PREVIEW_SHARE_SECRET || env.VERCEL_PROTECTION_BYPASS_SECRET))
		throw Error("preview_access_forbidden_in_production_scheduler")
	if (String(env.PRICING_BULK_WORKER_TOKEN ?? "").trim().length < 32)
		throw Error("dedicated_pricing_token_required")
	return {
		url: new URL("/api/cron/pricing-bulk-jobs", origin),
		token: env.PRICING_BULK_WORKER_TOKEN.trim(),
		shareSecret: String(env.VERCEL_PREVIEW_SHARE_SECRET ?? "").trim(),
	}
}

export async function runScheduledTick(env, fetcher = fetch, log = console) {
	const started = performance.now()
	let stage = "configuration"
	try {
		const config = schedulerConfig(env)
		if (!config) {
			log.log(JSON.stringify({ event: "pricing_scheduler_paused" }))
			return
		}
		const drillFrom = Number(env.FAILURE_DRILL_FROM ?? NaN)
		const drillUntil = Number(env.FAILURE_DRILL_UNTIL ?? NaN)
		const now = Date.now()
		// A synthetic outage cannot outlive this short, fixed window.
		if (
			env.TARGET_ENVIRONMENT === "production" &&
			drillUntil > drillFrom &&
			drillUntil - drillFrom <= 180_000 &&
			now >= drillFrom && now < drillUntil
		) {
			stage = "synthetic_drill"
			throw Error("synthetic_scheduler_failure")
		}
		let cookie = ""
		if (config.shareSecret) {
			const bootstrap = new URL("/", previewOrigin)
			bootstrap.searchParams.set("_vercel_share", config.shareSecret)
			const access = await fetcher(bootstrap, {
				redirect: "manual",
				signal: AbortSignal.timeout(10_000),
			})
			const location = access.headers.get("location")
			if (
				![302, 307].includes(access.status) ||
				!location ||
				new URL(location, bootstrap).origin !== previewOrigin
			)
				throw Error("preview_share_access_failed")
			const cookies = access.headers.getSetCookie?.() ?? [access.headers.get("set-cookie") ?? ""]
			cookie =
				cookies
					.map((value) => value.split(";")[0])
					.find((value) => value.startsWith("_vercel_jwt=")) ?? ""
			if (!cookie || /[\r\n]/.test(cookie)) throw Error("preview_share_cookie_missing")
		}
		stage = "request"
		const response = await fetcher(config.url, {
			headers: {
				Authorization: `Bearer ${config.token}`,
				...(cookie ? { Cookie: cookie } : {}),
			},
			redirect: "manual",
			signal: AbortSignal.timeout(55_000),
		})
		stage = "response"
		if (!response.ok) throw Error("pricing_worker_request_failed")
		const text = await response.text()
		if (text.length > 8192) throw Error("pricing_worker_response_too_large")
		const result = JSON.parse(text)
		const counts = {}
		if (result.ok !== true) throw Error("pricing_worker_result_invalid")
		for (const name of [
			"recoveredJobs",
			"claimedJobs",
			"processedItems",
			"failedItems",
			"deferredItems",
			"finalizationFailures",
		]) {
			if (!Number.isSafeInteger(result[name]) || result[name] < 0)
				throw Error("pricing_worker_result_invalid")
			counts[name] = result[name]
		}
		const degraded = counts.failedItems > 0 || counts.finalizationFailures > 0
		log[degraded ? "error" : "log"](
			JSON.stringify({
				event: degraded ? "pricing_scheduler_degraded" : "pricing_scheduler_tick",
				...counts,
				durationMs: Math.round(performance.now() - started),
			})
		)
		if (degraded) throw Error("pricing_worker_degraded")
	} catch (error) {
		log.error(
			JSON.stringify({
				event: "pricing_scheduler_failed",
				stage,
				errorType: ["Error", "TypeError", "SyntaxError", "TimeoutError", "AbortError"].includes(error?.name)
					? error.name
					: "UnknownError",
				durationMs: Math.round(performance.now() - started),
			})
		)
		// A failed invocation is visible in hosting metrics; the next cron retries.
		throw Error("pricing_scheduler_failed")
	}
}

export default {
	async fetch() {
		return new Response("Not found", { status: 404 })
	},
	async scheduled(_event, env) {
		await runScheduledTick(env)
	},
}
