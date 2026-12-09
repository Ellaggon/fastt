import test from "node:test"
import assert from "node:assert/strict"
import worker, { schedulerConfig, runScheduledTick, previewOrigin, betaOrigin } from "./worker.mjs"

const env = {
	ENABLED: "true",
	APP_ORIGIN: previewOrigin,
	PRICING_BULK_WORKER_TOKEN: "synthetic-worker-credential-for-tests-only",
}
const result = {
	ok: true,
	recoveredJobs: 0,
	claimedJobs: 0,
	processedItems: 0,
	failedItems: 0,
	deferredItems: 0,
	finalizationFailures: 0,
}
function logger() {
	const lines = []
	return { lines, log: (value) => lines.push(value), error: (value) => lines.push(value) }
}

test("paused by default and cannot use Production or a different host", () => {
	assert.equal(schedulerConfig({}), null)
	for (const origin of [
		"https://fastt-five.vercel.app",
		"http://localhost:4321",
		"https://other.example",
		previewOrigin + "/",
	])
		assert.throws(() => schedulerConfig({ ...env, APP_ORIGIN: origin }))
	assert.throws(() => schedulerConfig({ ...env, PRICING_BULK_WORKER_TOKEN: "" }))
})
test("one sequential request, no redirect following or credential leakage", async () => {
	const log = logger()
	let calls = 0
	await runScheduledTick(
		env,
		async (url, options) => {
			calls++
			assert.equal(url.pathname, "/api/cron/pricing-bulk-jobs")
			assert.equal(options.redirect, "manual")
			assert.equal(options.headers.Authorization, `Bearer ${env.PRICING_BULK_WORKER_TOKEN}`)
			return Response.json({
				...result,
				leaseToken: "private-lease-not-for-logs",
				ignored: "sensitive-detail",
			})
		},
		log
	)
	assert.equal(calls, 1)
	assert.match(log.lines[0], /pricing_scheduler_tick/)
	assert.doesNotMatch(log.lines.join(""), /private-lease|sensitive-detail|synthetic-worker/)
})
test("a failed tick remains failed and the next tick can recover", async () => {
	const log = logger()
	let calls = 0
	const fetcher = async () =>
		++calls === 1
			? new Response("private upstream failure", { status: 503 })
			: Response.json(result)
	await assert.rejects(runScheduledTick(env, fetcher, log), /pricing_scheduler_failed/)
	await runScheduledTick(env, fetcher, log)
	assert.equal(calls, 2)
	assert.doesNotMatch(log.lines.join(""), /private upstream/)
})
test("malformed, oversized and degraded responses are visible failures", async () => {
	for (const response of [
		new Response(null, { status: 302, headers: { Location: "https://other.example" } }),
		Response.json({ ok: false }),
		Response.json({ ...result, processedItems: -1 }),
		new Response("x".repeat(8193)),
		Response.json({ ...result, failedItems: 1 }),
	])
		await assert.rejects(runScheduledTick(env, async () => response, logger()))
})
test("incoming HTTP cannot trigger the scheduler", async () => {
	assert.equal((await worker.fetch(new Request("https://example.test"))).status, 404)
})

test("failure diagnostics expose only the stage and an allowlisted error type", async () => {
	const log = logger()
	await assert.rejects(runScheduledTick(env, async () => {
		throw new TypeError("private upstream credential must not be logged")
	}, log))
	const failure = JSON.parse(log.lines[0])
	assert.equal(failure.stage, "request")
	assert.equal(failure.errorType, "TypeError")
	assert.doesNotMatch(log.lines.join(""), /private upstream credential/)
})

test("beta has an explicit target and rejects Preview credentials and mixed origins", () => {
	const beta = { ...env, TARGET_ENVIRONMENT: "production", APP_ORIGIN: betaOrigin }
	assert.equal(schedulerConfig(beta).url.origin, betaOrigin)
	assert.throws(() => schedulerConfig({ ...beta, APP_ORIGIN: previewOrigin }))
	assert.throws(() => schedulerConfig({ ...env, APP_ORIGIN: betaOrigin }))
	assert.throws(() => schedulerConfig({ ...beta, VERCEL_PREVIEW_SHARE_SECRET: "not-allowed" }))
	assert.throws(() => schedulerConfig({ ...beta, VERCEL_PROTECTION_BYPASS_SECRET: "not-allowed" }))
})

test("hosted fault drill is bounded, production-only and recovers after expiry", async () => {
	const now = Date.now()
	const beta = { ...env, TARGET_ENVIRONMENT: "production", APP_ORIGIN: betaOrigin,
		FAILURE_DRILL_FROM: String(now - 1000),
		FAILURE_DRILL_UNTIL: String(now + 60_000),
	}
	let calls = 0
	const fetcher = async () => { calls++; return Response.json(result) }
	const log = logger()
	await assert.rejects(runScheduledTick(beta, fetcher, log), /pricing_scheduler_failed/)
	assert.equal(calls, 0)
	assert.equal(JSON.parse(log.lines[0]).stage, "synthetic_drill")
	for (const overrides of [
		{ FAILURE_DRILL_UNTIL: String(now - 1) },
		{ FAILURE_DRILL_UNTIL: String(now + 3600_000) },
		{ FAILURE_DRILL_FROM: "invalid" },
		{ TARGET_ENVIRONMENT: "preview", APP_ORIGIN: previewOrigin },
	]) await runScheduledTick({ ...beta, ...overrides }, fetcher, logger())
	assert.equal(calls, 4)
})
