import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
	cleanEnvironment,
	sha256,
	validatePlan,
	summarizeVitest,
	verify,
	measure,
	assertRuntime,
} from "./beta-release-evidence.mjs"

test("rejects changes of runtime between capture and execution", () => {
	const expected = { node: "v24.4.1", pnpm: "9.15.4", platform: "darwin", arch: "arm64" }
	assert.doesNotThrow(() => assertRuntime(expected, { ...expected }))
	for (const key of Object.keys(expected))
		assert.throws(
			() => assertRuntime(expected, { ...expected, [key]: "different" }),
			/Runtime differs/
		)
})

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "fastt-beta-evidence-"))
	const files = {
		"vitest.config.ts": "export default {}",
		"tests/a.test.ts": "test",
		"src/a.ts": "source",
		"docs/history.md": "Status: partial\nLast verified: 2026-09-01",
	}
	const hashes = {}
	for (const [path, value] of Object.entries(files)) {
		mkdirSync(join(root, "source", path, ".."), { recursive: true })
		writeFileSync(join(root, "source", path), value)
		hashes[path] = sha256(value)
	}
	const plan = {
		version: 1,
		scopeApproval: "pending-owner-confirmation",
		groups: [{ id: "core", config: "vitest.config.ts", tests: ["tests/a.test.ts"] }],
		scenarios: [
			{
				id: "a",
				title: "scenario",
				groups: ["core"],
				tests: ["tests/a.test.ts"],
				sources: ["src/a.ts"],
				history: ["docs/history.md"],
				remaining: "hosted certification",
				phase: 2,
			},
		],
	}
	const snapshot = {
		commit: "immutable-source-reference",
		files: hashes,
		runtime: { node: "recorded" },
	}
	const values = {
		"plan.json": JSON.stringify(plan),
		"snapshot.json": JSON.stringify(snapshot),
		"source.tar": "synthetic-test-archive",
	}
	const sums = {}
	for (const name of Object.keys(values).sort()) {
		writeFileSync(join(root, name), values[name])
		sums[name] = sha256(values[name])
	}
	writeFileSync(join(root, "checksums.json"), JSON.stringify(sums))
	return { root, plan, dispose: () => rmSync(root, { recursive: true, force: true }) }
}

test("child environment does not inherit service credentials or production flags", () => {
	const env = cleanEnvironment({
		PATH: "/bin",
		DATABASE_URL: "secret",
		SUPABASE_SERVICE_ROLE_KEY: "secret",
		NODE_OPTIONS: "--import=evil",
		VERCEL_ENV: "production",
		TOURS_CHECKOUT_ENABLED: "true",
	})
	assert.equal(env.FASTT_DATA_ENV, "test")
	assert.equal(env.PATH, "/bin")
	for (const key of [
		"DATABASE_URL",
		"SUPABASE_SERVICE_ROLE_KEY",
		"NODE_OPTIONS",
		"VERCEL_ENV",
		"TOURS_CHECKOUT_ENABLED",
	])
		assert.equal(env[key], undefined)
})
test("requires actual scenarios, existing references and known test groups", () => {
	const f = fixture()
	try {
		assert.equal(validatePlan(f.plan, join(f.root, "source")), true)
		const missing = structuredClone(f.plan)
		missing.scenarios[0].history = ["docs/missing.md"]
		assert.throws(() => validatePlan(missing, join(f.root, "source")), /Missing/)
		const unknown = structuredClone(f.plan)
		unknown.scenarios[0].groups = ["unknown"]
		assert.throws(() => validatePlan(unknown, join(f.root, "source")), /Unknown/)
		const duplicate = structuredClone(f.plan)
		duplicate.scenarios.push(duplicate.scenarios[0])
		assert.throws(() => validatePlan(duplicate, join(f.root, "source")), /Duplicate/)
	} finally {
		f.dispose()
	}
})
test("rejects path traversal and integration suites in credential-free execution groups", () => {
	const f = fixture()
	try {
		const bad = structuredClone(f.plan)
		bad.scenarios[0].sources = ["../secret"]
		assert.throws(() => validatePlan(bad, join(f.root, "source")), /Unsafe/)
		const db = structuredClone(f.plan)
		db.groups[0].tests = ["tests/integration/a.test.ts"]
		assert.throws(() => validatePlan(db, join(f.root, "source")), /credential-free/)
	} finally {
		f.dispose()
	}
})
test("does not count missing, skipped, empty or failed test runs as passed", () => {
	const report = {
		success: true,
		numTotalTests: 2,
		numPassedTests: 2,
		numFailedTests: 0,
		numPendingTests: 0,
		testResults: [{ name: "/source/tests/a.test.ts", status: "passed" }],
	}
	assert.equal(summarizeVitest(report, 0, ["tests/a.test.ts"]).passed, true)
	assert.equal(summarizeVitest(report, 1, ["tests/a.test.ts"]).passed, false)
	assert.equal(
		summarizeVitest({ ...report, numPendingTests: 1 }, 0, ["tests/a.test.ts"]).passed,
		false
	)
	assert.equal(
		summarizeVitest({ ...report, numTotalTests: 0 }, 0, ["tests/a.test.ts"]).passed,
		false
	)
	assert.equal(summarizeVitest(report, 0, ["tests/missing.test.ts"]).passed, false)
})
test("verifies sources and evidence without treating historical metadata as a new run", () => {
	const f = fixture()
	try {
		assert.equal(verify(f.root).sourceFiles, 4)
		const result = measure(f.root)
		assert.equal(result.phaseOneTechnicalComplete, false)
		assert.equal(result.metrics.freshEvidenceRetained, false)
		assert.equal(result.releaseAuthorized, false)
		assert.equal(result.ownerScopeConfirmation, "pending-owner-confirmation")
	} finally {
		f.dispose()
	}
})
test("detects source tampering", () => {
	const f = fixture()
	try {
		writeFileSync(join(f.root, "source/src/a.ts"), "modified")
		assert.throws(() => verify(f.root), /Source changed/)
	} finally {
		f.dispose()
	}
})

test("detects additional source files not present in the candidate", () => {
	const f = fixture()
	try {
		writeFileSync(join(f.root, "source/src/extra.ts"), "extra")
		assert.throws(() => verify(f.root), /Unexpected source file/)
	} finally {
		f.dispose()
	}
})
test("detects archive tampering", () => {
	const f = fixture()
	try {
		writeFileSync(join(f.root, "source.tar"), "modified")
		assert.throws(() => verify(f.root), /Evidence changed/)
	} finally {
		f.dispose()
	}
})
test("detects missing and unindexed evidence", () => {
	const f = fixture()
	try {
		writeFileSync(join(f.root, "unindexed.log"), "new")
		assert.throws(() => verify(f.root), /Unindexed/)
	} finally {
		f.dispose()
	}
})
