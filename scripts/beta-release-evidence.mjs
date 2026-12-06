import { createHash } from "node:crypto"
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, lstatSync } from "node:fs"
import { dirname, resolve, relative, join, isAbsolute } from "node:path"
import { fileURLToPath } from "node:url"

export const sha256 = (value) => createHash("sha256").update(value).digest("hex")
const json = (path) => JSON.parse(readFileSync(path, "utf8"))
const save = (path, value) =>
	writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { flag: "wx" })
const git = (root, ...args) =>
	execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim()
const safePath = (root, name) => {
	if (isAbsolute(name) || name.split(/[\\/]/).includes("..")) throw Error("Unsafe evidence path")
	const path = resolve(root, name)
	if (!path.startsWith(resolve(root) + "/")) throw Error("Path escapes bundle")
	return path
}
export function cleanEnvironment(env = process.env) {
	const clean = {
		FASTT_DATA_ENV: "test",
		CI: "true",
		NO_COLOR: "1",
		FASTT_DOCUMENT_PIPELINE_ENABLED: "false",
	}
	for (const key of ["PATH", "HOME", "TMPDIR", "LANG", "SYSTEMROOT"])
		if (env[key]) clean[key] = env[key]
	return clean
}
export function assertRuntime(expected, actual) {
	for (const key of ["node", "pnpm", "platform", "arch"])
		if (expected[key] !== actual[key])
			throw Error("Runtime differs from captured candidate: " + key)
}
export function validatePlan(plan, root) {
	if (plan.version !== 1 || !plan.groups?.length || !plan.scenarios?.length)
		throw Error("Invalid plan")
	const groups = new Map(plan.groups.map((g) => [g.id, g]))
	if (
		groups.size !== plan.groups.length ||
		new Set(plan.scenarios.map((s) => s.id)).size !== plan.scenarios.length
	)
		throw Error("Duplicate IDs")
	for (const g of groups.values()) {
		if (
			!/^[a-z-]+$/.test(g.id) ||
			!g.tests.length ||
			!["vitest.config.ts", "vitest.astro.config.ts"].includes(g.config)
		)
			throw Error("Invalid test group")
		for (const file of g.tests)
			if (!file.startsWith("tests/") || file.startsWith("tests/integration/"))
				throw Error("Only selected credential-free tests may run")
		for (const file of [g.config, ...g.tests])
			if (!existsSync(safePath(root, file))) throw Error("Missing group file: " + file)
	}
	for (const s of plan.scenarios) {
		if (
			!s.id ||
			!s.title ||
			!s.remaining ||
			!Number.isInteger(s.phase) ||
			s.phase < 2 ||
			!s.sources?.length ||
			!s.history?.length
		)
			throw Error("Unclassified scenario")
		for (const id of s.groups) if (!groups.has(id)) throw Error("Unknown group")
		for (const file of [...s.tests, ...s.sources, ...s.history])
			if (!existsSync(safePath(root, file))) throw Error("Missing scenario file: " + file)
		for (const file of s.tests)
			if (s.groups.length && !s.groups.some((id) => groups.get(id).tests.includes(file)))
				throw Error("Unmapped test: " + file)
	}
	return true
}
export function summarizeVitest(report, exitCode, expectedFiles) {
	const results = report.testResults ?? []
	const missing = expectedFiles.filter(
		(file) => !results.some((r) => r.name?.replaceAll("\\", "/").endsWith("/" + file))
	)
	const total = Number(report.numTotalTests ?? 0)
	const passed = Number(report.numPassedTests ?? 0)
	const pending = Number(report.numPendingTests ?? 0) + Number(report.numTodoTests ?? 0)
	return {
		passed:
			exitCode === 0 &&
			report.success === true &&
			total > 0 &&
			passed === total &&
			pending === 0 &&
			!missing.length &&
			Number(report.numFailedTests ?? 0) === 0 &&
			results.every((r) => r.status === "passed"),
		total,
		passedTests: passed,
		pendingTests: pending,
		missingFiles: missing,
	}
}
function indexFiles(bundle) {
	const files = {}
	const walk = (dir, prefix = "") => {
		for (const name of readdirSync(dir).sort()) {
			const key = prefix + name
			if (["source", "node_modules"].includes(key) || key === "checksums.json") continue
			const path = join(dir, name),
				stat = lstatSync(path)
			if (stat.isSymbolicLink()) throw Error("Unexpected evidence symlink")
			if (stat.isDirectory()) walk(path, key + "/")
			else files[key] = sha256(readFileSync(path))
		}
	}
	walk(bundle)
	return files
}
function seal(bundle) {
	const files = indexFiles(bundle)
	writeFileSync(join(bundle, "checksums.json"), JSON.stringify(files, null, 2) + "\n")
}
export function verify(bundle) {
	const checksums = json(join(bundle, "checksums.json"))
	if (
		!Object.keys(checksums).length ||
		!checksums["snapshot.json"] ||
		!checksums["source.tar"] ||
		!checksums["plan.json"]
	)
		throw Error("Incomplete evidence index")
	for (const [name, digest] of Object.entries(checksums))
		if (sha256(readFileSync(safePath(bundle, name))) !== digest)
			throw Error("Evidence changed: " + name)
	if (JSON.stringify(indexFiles(bundle)) !== JSON.stringify(checksums))
		throw Error("Unindexed evidence")
	const snapshot = json(join(bundle, "snapshot.json"))
	const sourceRoot = join(bundle, "source")
	const generated = new Set([
		"node_modules",
		".astro",
		"dist",
		"artifacts",
		"test-results",
		".vitest",
	])
	const inspectSource = (dir, prefix = "") => {
		for (const name of readdirSync(dir)) {
			const key = prefix + name
			if (!prefix && generated.has(name)) continue
			const path = join(dir, name),
				stat = lstatSync(path)
			if (stat.isSymbolicLink()) throw Error("Unexpected source symlink: " + key)
			if (stat.isDirectory()) inspectSource(path, key + "/")
			else if (!Object.hasOwn(snapshot.files, key)) throw Error("Unexpected source file: " + key)
		}
	}
	inspectSource(sourceRoot)
	for (const [name, digest] of Object.entries(snapshot.files)) {
		const path = safePath(join(bundle, "source"), name)
		if (
			!existsSync(path) ||
			lstatSync(path).isSymbolicLink() ||
			sha256(readFileSync(path)) !== digest
		)
			throw Error("Source changed: " + name)
	}
	validatePlan(json(join(bundle, "plan.json")), join(bundle, "source"))
	return {
		verified: true,
		sourceFiles: Object.keys(snapshot.files).length,
		evidenceFiles: Object.keys(checksums).length,
		commit: snapshot.commit,
	}
}
export function capture(root, bundle, planPath) {
	if (existsSync(bundle)) throw Error("Bundle already exists; never overwrite a run")
	const commit = git(root, "rev-parse", "HEAD"),
		tree = git(root, "rev-parse", "HEAD^{tree}")
	// Candidate code must be committed. Only this evidence tooling/documentation may differ.
	const allowed = (p) =>
		p.startsWith("docs/") || p.startsWith("scripts/beta-") || p === "package.json"
	const dirty = git(root, "diff", "--name-only", "HEAD").split("\n").filter(Boolean)
	const untracked = git(root, "ls-files", "--others", "--exclude-standard")
		.split("\n")
		.filter(Boolean)
	if ([...dirty, ...untracked].some((p) => !allowed(p)))
		throw Error("Uncommitted candidate code; commit or explicitly select a clean candidate first")
	// package.json may contain only evidence commands; it is not silently included in the candidate.
	if (dirty.includes("package.json")) throw Error("Commit package changes before capture")
	const entries = git(root, "ls-tree", "-r", "--name-only", commit).split("\n").filter(Boolean)
	for (const entry of entries) {
		safePath(root, entry)
		if (/(^|\/)\.env($|\.)/.test(entry) && !entry.endsWith(".env.example"))
			throw Error("Environment file in candidate")
	}
	mkdirSync(bundle, { recursive: true })
	mkdirSync(join(bundle, "source"))
	execFileSync(
		"git",
		["archive", "--format=tar", "--output=" + join(bundle, "source.tar"), commit],
		{ cwd: root }
	)
	execFileSync("tar", ["-xf", join(bundle, "source.tar"), "-C", join(bundle, "source")])
	const plan = json(planPath)
	validatePlan(plan, join(bundle, "source"))
	const files = {}
	for (const entry of entries) {
		if (!entry) continue
		const path = safePath(join(bundle, "source"), entry)
		if (!existsSync(path) || lstatSync(path).isSymbolicLink())
			throw Error("Unsupported source entry: " + entry)
		if (/(^|\/)\.env($|\.)/.test(entry) && !entry.endsWith(".env.example"))
			throw Error("Environment file in candidate")
		files[entry] = sha256(readFileSync(path))
	}
	const history = [...new Set(plan.scenarios.flatMap((s) => s.history))].map((path) => {
		const body = readFileSync(join(bundle, "source", path), "utf8")
		return {
			path,
			sha256: files[path],
			documentStatus: body.match(/^Status:\s*(.+)$/m)?.[1]?.trim() ?? "unknown",
			documentVerifiedAt: body.match(/^Last verified:\s*(.+)$/m)?.[1]?.trim() ?? "unknown",
			testedCodeIdentity: "not-proven-by-document-metadata",
		}
	})
	let comparison
	try {
		comparison = {
			...plan.comparison,
			available: true,
			changedPaths: git(root, "diff", "--name-only", plan.comparison.ref, commit)
				.split("\n")
				.filter(Boolean),
		}
	} catch {
		comparison = { ...plan.comparison, available: false, changedPaths: null }
	}
	const runtime = {
		node: process.version,
		pnpm: execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim(),
		platform: process.platform,
		arch: process.arch,
		recommendedNode: readFileSync(join(bundle, "source/.nvmrc"), "utf8").trim(),
	}
	save(join(bundle, "plan.json"), plan)
	mkdirSync(join(bundle, "tooling"))
	writeFileSync(
		join(bundle, "tooling/beta-release-evidence.mjs"),
		readFileSync(fileURLToPath(import.meta.url))
	)
	writeFileSync(
		join(bundle, "tooling/beta-release-evidence.test.mjs"),
		readFileSync(fileURLToPath(import.meta.url).replace(/\.mjs$/, ".test.mjs"))
	)
	save(join(bundle, "snapshot.json"), {
		version: 1,
		capturedAt: new Date().toISOString(),
		commit,
		tree,
		scope: plan.scope,
		scopeApproval: plan.scopeApproval,
		archiveSha256: sha256(readFileSync(join(bundle, "source.tar"))),
		files,
		runtime,
		history,
		comparison,
		excludedWorkingTreeChanges: [...dirty, ...untracked],
		secrets: "No local env, cookies, credentials, database dumps or browser sessions included",
	})
	seal(bundle)
	return verify(bundle)
}
export function run(bundle, { downloadDependencies = false } = {}) {
	verify(bundle)
	assertRuntime(json(join(bundle, "snapshot.json")).runtime, {
		node: process.version,
		pnpm: execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim(),
		platform: process.platform,
		arch: process.arch,
	})
	if (
		sha256(readFileSync(fileURLToPath(import.meta.url))) !==
		sha256(readFileSync(join(bundle, "tooling/beta-release-evidence.mjs")))
	)
		throw Error("Use the captured runner or capture a new bundle after tooling changes")
	if (existsSync(join(bundle, "results.json")))
		throw Error("Run already recorded; create a new bundle")
	const source = join(bundle, "source"),
		plan = json(join(bundle, "plan.json")),
		results = []
	mkdirSync(join(bundle, "results"))
	const execute = (id, args, expectedFiles) => {
		const startedAt = new Date().toISOString()
		const result = spawnSync("pnpm", args, {
			cwd: source,
			env: cleanEnvironment(),
			encoding: "utf8",
			timeout: 600000,
			maxBuffer: 24 * 1024 * 1024,
		})
		writeFileSync(
			join(bundle, "results", id + ".log"),
			(result.stdout ?? "") + (result.stderr ?? "")
		)
		const reportPath = join(bundle, "results", id + ".json")
		let summary = { passed: result.status === 0 && !result.error }
		if (expectedFiles)
			summary = existsSync(reportPath)
				? summarizeVitest(json(reportPath), result.status, expectedFiles)
				: { passed: false, reason: "missing-json-report" }
		results.push({
			id,
			command: ["pnpm", ...args.map((a) => a.replace(bundle, "<bundle>"))],
			startedAt,
			endedAt: new Date().toISOString(),
			exitCode: result.status,
			timedOut: result.error?.code === "ETIMEDOUT",
			...summary,
		})
		seal(bundle)
		console.log(id + ": " + (summary.passed ? "passed" : "failed"))
		return summary.passed
	}
	const installed = execute("dependencies", [
		"install",
		...(downloadDependencies ? [] : ["--offline"]),
		"--frozen-lockfile",
		"--ignore-scripts",
	])
	if (installed) {
		execute("evidence-tool", [
			"exec",
			"node",
			"--test",
			join(bundle, "tooling/beta-release-evidence.test.mjs"),
		])
		for (const g of plan.groups)
			execute(
				g.id,
				[
					"exec",
					"vitest",
					"run",
					"--config",
					g.config,
					...g.tests,
					"--reporter=json",
					"--outputFile=" + join(bundle, "results", g.id + ".json"),
				],
				g.tests
			)
		execute("types", ["exec", "astro", "check"])
	}
	const scenarios = plan.scenarios.map((s) => ({
		...s,
		currentAutomation: s.groups.length
			? s.groups.every((id) => results.find((r) => r.id === id)?.passed)
				? "passed-selected-tests"
				: "not-passed"
			: "not-run-in-this-phase",
		operationalCertification: "pending",
		historicalEvidenceCountsAsCurrentRun: false,
	}))
	save(join(bundle, "results.json"), {
		version: 1,
		environment: "isolated-source-copy-without-service-credentials",
		results,
		scenarios,
		releaseAuthorized: false,
	})
	seal(bundle)
	return measure(bundle)
}
export function measure(bundle) {
	const integrity = verify(bundle),
		plan = json(join(bundle, "plan.json"))
	const evidence = existsSync(join(bundle, "results.json"))
		? json(join(bundle, "results.json"))
		: null
	const metrics = {
		exactCandidate: Boolean(integrity.commit),
		sourceIntegrity: integrity.verified,
		scenarioTraceability: plan.scenarios.every(
			(s) => s.sources.length && s.history.length && s.remaining && s.phase
		),
		freshEvidenceRetained:
			Boolean(evidence?.results.length) &&
			evidence.results.every(
				(r) =>
					r.startedAt &&
					r.endedAt &&
					r.command &&
					existsSync(join(bundle, "results", r.id + ".log"))
			),
		selectedChecksPassed:
			Boolean(evidence?.results.length) &&
			evidence.results.every((r) => r.passed) &&
			plan.groups.every((g) => evidence.results.some((r) => r.id === g.id)) &&
			evidence.results.some((r) => r.id === "types") &&
			evidence.results.some((r) => r.id === "evidence-tool"),
	}
	return {
		commit: integrity.commit,
		metrics,
		phaseOneTechnicalComplete: Object.values(metrics).every(Boolean),
		scenarios: plan.scenarios.length,
		pendingOperationalScenarios: plan.scenarios.length,
		ownerScopeConfirmation: plan.scopeApproval,
		releaseAuthorized: false,
		runtime: json(join(bundle, "snapshot.json")).runtime,
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const [command, output] = process.argv.slice(2)
		if (!output || !["capture", "run", "verify", "measure"].includes(command))
			throw Error(
				"Usage: node scripts/beta-release-evidence.mjs capture|run|verify|measure artifacts/<unique-bundle>"
			)
		const root = git(process.cwd(), "rev-parse", "--show-toplevel"),
			bundle = resolve(root, output)
		if (
			!relative(root, bundle).startsWith("artifacts/") ||
			relative(root, bundle).split("/").includes("..")
		)
			throw Error("Bundle must be inside ignored artifacts directory")
		const result =
			command === "capture"
				? capture(
						root,
						bundle,
						join(dirname(fileURLToPath(import.meta.url)), "beta-evidence-plan.json")
					)
				: command === "run"
					? run(bundle, { downloadDependencies: process.argv.includes("--download-dependencies") })
					: command === "verify"
						? verify(bundle)
						: measure(bundle)
		console.log(JSON.stringify(result, null, 2))
		if (result.phaseOneTechnicalComplete === false) process.exitCode = 1
	} catch (error) {
		console.error(error.message)
		process.exitCode = 1
	}
}
