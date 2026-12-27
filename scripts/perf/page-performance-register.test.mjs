import { test } from "node:test"
import assert from "node:assert/strict"
import { routeForFile, summarize, humanRegister } from "./page-performance-register.mjs"

test("normalizes index and parameterized routes without concrete IDs", () => {
	assert.equal(routeForFile("index.astro"), "/")
	assert.equal(routeForFile("product/[id]/index.astro"), "/product/[id]")
})
const sample = { route: "/product/[id]", phase: "load", durationMs: 600,
	environment: "local-dev", cache: "miss", measuredAt: "2026-11-06T12:00:00Z" }
test("leaves unknown metrics blank, never zero", () => {
	assert.deepEqual(summarize([sample.route], [])[0],
		[sample.route, "load", "pending", "", "", 0, "", "", "", "", "", "", ""])
})
test("separates environment, phase and cache populations", () => {
	const rows = summarize([sample.route], [sample, { ...sample, environment: "production", durationMs: 100 }])
	assert.equal(rows[0][6], 600)
	assert.equal(rows[1][6], 100)
	assert.equal(rows[2][2], "pending")
})
test("rejects credentials, invalid durations and concrete routes", () => {
	for (const change of [{ token: "secret" }, { durationMs: -1 }, { route: "/product/private-id" }])
		assert.throws(() => summarize([sample.route], [{ ...sample, ...change }]))
})
test("keeps hosting, revision and first load separate within preview", () => {
	const base = { ...sample, environment: "preview", hosting: "netlify",
		revision: "b70c54e", scenario: "first-load" }
	const rows = summarize([sample.route], [
		base, { ...base, durationMs: 900 }, { ...base, hosting: "vercel" },
		{ ...base, revision: "96703d0" }, { ...base, scenario: "repeat-load" },
		{ ...base, scenario: "navigation" },
	])
	assert.deepEqual(rows.filter((row) => row[2] === "measured").map((row) => row.slice(5, 6)),
		[[2], [1], [1], [1], [1]])
	assert.deepEqual(rows[0].slice(-3), ["netlify", "b70c54e", "first-load"])
})
test("rejects unrecognized comparison dimensions", () => {
	for (const change of [{ hosting: "unknown" }, { revision: "branch/main" },
		{ scenario: "unknown" }, { phase: "save", scenario: "navigation" }])
		assert.throws(() => summarize([sample.route], [{ ...sample, ...change }]))
})

test("human register shows Cloudflare measurements and distinguishes pending samples", () => {
	const rows = summarize([sample.route], [{ ...sample, hosting: "cloudflare" }])
	const report = humanRegister(rows)
	assert.match(report, /cloudflare/)
	assert.match(report, /0\.60 s/)
	assert.match(report, /save \(sin muestra/)
})

test("human register includes actual Worker comparison and CPU independently", () => {
	const report = humanRegister([], {
		sourceRevision: "abcdef12",
		results: {},
		cloudflareFollowups: [{
			revision: "abcdef12",
			deployment: "123456789",
			summary: [900, 1000, 1100],
			catalog: [1200],
			summaryCpuMs: [200, 220, 240],
			catalogCpuMs: [180],
		}],
	})
	assert.match(report, /Cloudflare Workers \| abcdef12 \| 1\.00 s/)
	assert.match(report, /12345678 \| 220 ms/)
	assert.doesNotMatch(report, /Cloudflare Workers \| Pendiente/)
})
