import { cpSync, readFileSync, writeFileSync, mkdirSync, symlinkSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { parse } from "dotenv"
import { assertRehearsalEnvironment } from "./beta-tour-rehearsal.mjs"

const hash = (value) => createHash("sha256").update(value).digest("hex")
const fingerprint = (value) => {
	const url = new URL(value)
	return (
		"dbfp_" +
		hash(
			`${url.protocol}//${decodeURIComponent(url.username)}@${url.hostname.toLowerCase()}:${url.port || "default"}${url.pathname}`
		).slice(0, 20)
	)
}

export function assessIntegratedTourReport(report, exitCode) {
	const cases = (report.testResults ?? []).flatMap((file) => file.assertionResults ?? [])
	const selected = cases.filter((item) => !item.fullName.includes("browser preparation:"))
	const groups = {
		reservations: selected.filter(
			(item) =>
				!/step four:|step five:|step six:|step seven:|one percent tour commission|step six commission adjustments/.test(
					item.fullName
				)
		),
		operations: selected.filter((item) => /step four:/.test(item.fullName)),
		finance: selected.filter((item) =>
			/step five:|one percent tour commission/.test(item.fullName)
		),
		refunds: selected.filter((item) =>
			/step six:|step six commission adjustments/.test(item.fullName)
		),
		journeys: selected.filter((item) => /step seven:/.test(item.fullName)),
	}
	const expected = { reservations: 9, operations: 6, finance: 50, refunds: 27, journeys: 2 }
	const required = [
		"integrated performed service",
		"integrated cancelled booking",
		"competing tour holds",
		"expiry racing confirmation",
		"booking notifications persist retries",
		"connected local commission workflow",
		"connected refund",
		"dispute blocks",
		"F5-01",
		"F5-02",
		"F5-03",
		"F5-04",
		"F5-05",
		"F5-06",
		"F5-07",
		"F5-08",
		"F6-01",
		"F6-02",
		"F6-03",
		"F6-04",
		"F6-05",
		"F6-06",
	]
	return {
		cases,
		selected,
		groups: Object.fromEntries(
			Object.entries(groups).map(([name, rows]) => [
				name,
				{
					expected: expected[name],
					tests: rows.length,
					passed: rows.filter((item) => item.status === "passed").length,
				},
			])
		),
		passed:
			exitCode === 0 &&
			report.success === true &&
			selected.length === 94 &&
			selected.every((item) => item.status === "passed") &&
			Object.entries(groups).every(([name, rows]) => rows.length === expected[name]) &&
			required.every((name) => selected.some((item) => item.fullName.includes(name))),
	}
}

export function integratedTourVerdict(report) {
	const localIntegrationPassed =
		report.result === "passed" &&
		report.integratedTests?.passed === true &&
		report.resourcesRemoved === true &&
		report.syntheticOnly === true &&
		report.operationalConnectionsLoaded === false &&
		report.publishedPortsLoopbackOnly === true &&
		report.tourRehearsal?.stepTwoPassed === true &&
		[
			"providerIdentityRestored",
			"providerAuthorizationRestored",
			"administratorIdentityRestored",
			"administratorAuthorizationRestored",
			"anonymousDenied",
			"invalidTokenDenied",
			"wrongPasswordDenied",
			"providerDeniedAdmin",
			"administratorDeniedProvider",
			"bothDeniedPayoutRelease",
			"legacyAllowlistDisabled",
		].every((key) => report.checks?.[key] === true)
	return {
		localIntegrationPassed,
		hostedCertified: false,
		liveMoneyCertified: false,
		commercialOpeningApproved: false,
		qualityChecks: "separate-evidence-required",
		groups: report.integratedTests?.groups ?? {},
		pending: ["FIN-01", "FIN-02", "FIN-03", "DOC-01", "MAIL-01", "MAIL-02"],
		limits: [
			"synthetic local data; USD fixtures are not commercial terms",
			"stubbed identity in integration; separate real local Auth preflight",
			"no hosted UI, independent service verification, fiscal issuance or bank execution",
			"log delivery is not mailbox receipt; docker external egress is not blocked",
		],
	}
}

export function assessTourTestReport(
	report,
	exitCode,
	operations = false,
	finance = false,
	refunds = false
) {
	const cases = (report.testResults ?? []).flatMap((file) => file.assertionResults ?? [])
	const selected = cases.filter((item) =>
		refunds
			? /step six:|step six commission adjustments/.test(item.fullName)
			: finance
				? /step five:|one percent tour commission/.test(item.fullName)
				: operations
					? /step four:|quotes before cancellation|authorizes trip\/check-in matrix/.test(
							item.fullName
						)
					: !item.fullName.includes("step four:") &&
						!item.fullName.includes("step five:") &&
						!item.fullName.includes("step six:") &&
						!item.fullName.includes("step seven:") &&
						!item.fullName.includes("browser preparation:")
	)
	const required = refunds
		? [
				"F6-01",
				"F6-02",
				"F6-03",
				"F6-04",
				"F6-05",
				"F6-06",
				"connected refund",
				"dispute blocks",
				"tour cancellation ledger",
			]
		: finance
			? [
					"tour collection",
					"tour finance rejects",
					"tour commission binds",
					"one percent persists",
					"connected local commission workflow",
					"F5-01",
					"F5-02",
					"F5-03",
					"F5-04",
					"F5-05",
					"F5-06",
					"F5-07",
				]
			: operations
				? [
						"provider attendance",
						"no-show replay",
						"guest_cancelled",
						"provider_cancelled",
						"quotes before cancellation",
						"authorizes trip/check-in matrix",
						"guest cancellation previews",
						"booking notifications persist retries",
					]
				: [
						"competing tour holds",
						"expired tour hold",
						"expiry racing confirmation",
						"tour confirmation freezes terms",
					]
	return {
		cases,
		selected,
		passed:
			exitCode === 0 &&
			report.success === true &&
			selected.length === (refunds ? 27 : finance ? 50 : operations ? 8 : 9) &&
			selected.every((item) => item.status === "passed") &&
			required.every((name) => selected.some((item) => item.fullName.includes(name))),
	}
}

export function reservationTestEnvironment({ dbUrl, gateway, anonKey, prohibited }) {
	const env = {
		PATH: process.env.PATH,
		HOME: process.env.HOME,
		TMPDIR: process.env.TMPDIR || "/tmp",
		NODE_ENV: "test",
		FASTT_DATA_ENV: "test",
		SUPABASE_URL: gateway,
		SUPABASE_ANON_KEY: anonKey,
		SUPABASE_DB_POOLER_URL: dbUrl,
		DIRECT_URL: dbUrl,
		EMAIL_PROVIDER: "log",
		FASTT_DOCUMENT_PIPELINE_ENABLED: "false",
		FASTT_ENABLE_LIVE_MONEY_MOVEMENT: "false",
		LOCAL_QA_AUTH_ENABLED: "false",
		FASTT_INTERNAL_AUTH_ALLOWLIST_FALLBACK: "false",
	}
	assertRehearsalEnvironment(env)
	const target = fingerprint(dbUrl)
	if (!prohibited.length || prohibited.includes(target))
		throw Error("Database isolation not established")
	delete env.SUPABASE_DB_POOLER_URL
	delete env.DIRECT_URL
	return {
		...env,
		FASTT_TEST_DATABASE_URL: dbUrl,
		FASTT_TEST_DIRECT_URL: dbUrl,
		FASTT_TEST_DATABASE_FINGERPRINT: target,
		FASTT_PRODUCTION_DATABASE_FINGERPRINTS: prohibited.join(","),
	}
}

export async function runTourReservationTests({
	root,
	dir,
	dbUrl,
	gateway,
	anonKey,
	operations = false,
	browserUser,
	finance = false,
	refunds = false,
	integrated = false,
}) {
	// Read operational identities only in the parent; never pass those URLs to the test child.
	const operational = parse(readFileSync(join(root, ".env")))
	const prohibited = [
		...new Set(
			[
				operational.DIRECT_URL,
				operational.DATABASE_URL,
				operational.SUPABASE_DB_POOLER_URL,
				operational.SUPABASE_DB_URL,
			]
				.filter(Boolean)
				.map(fingerprint)
		),
	]
	const env = reservationTestEnvironment({ dbUrl, gateway, anonKey, prohibited })
	if (browserUser) {
		env.FASTT_REHEARSAL_GUEST_ID = browserUser.id
		env.FASTT_REHEARSAL_GUEST_EMAIL = browserUser.email
		env.FASTT_REHEARSAL_BOOKING_FILE = join(dir, "browser-booking.json")
	}
	const source = join(dir, "reservation-source")
	mkdirSync(source, { mode: 0o700 })
	for (const folder of ["src", "tests", "db"])
		cpSync(join(root, folder), join(source, folder), { recursive: true })
	for (const file of ["package.json", "pnpm-lock.yaml", "tsconfig.json", "vitest.config.ts"])
		cpSync(join(root, file), join(source, file))
	const sources = {}
	function index(folder, prefix = "") {
		for (const entry of readdirSync(folder, { withFileTypes: true })) {
			const path = join(folder, entry.name),
				key = prefix + entry.name
			if (entry.isSymbolicLink()) throw Error("Unexpected source symlink")
			if (entry.isDirectory()) index(path, key + "/")
			else sources[key] = hash(readFileSync(path))
		}
	}
	index(source)
	writeFileSync(
		join(dir, "reservation-source-checksums.json"),
		JSON.stringify(sources, null, 2) + "\n",
		{ mode: 0o600 }
	)
	symlinkSync(join(root, "node_modules"), join(source, "node_modules"), "dir")
	const output = join(dir, "reservation-tests.json")
	const selected = "tests/integration/tour-booking-e2e.test.ts"
	const supplemental = integrated
		? [
				"tests/financial/tour-commission-one-percent.test.ts",
				"tests/financial/tour-commission-adjustments.test.ts",
			]
		: refunds
			? ["tests/financial/tour-commission-adjustments.test.ts"]
			: finance
				? ["tests/financial/tour-commission-one-percent.test.ts"]
				: operations
					? [
							"tests/integration/refund-cancellation-engine.test.ts",
							"tests/integration/tour-check-in-and-guest-trip.test.ts",
						]
					: []
	const args = [
		"exec",
		"vitest",
		"run",
		"--config",
		"vitest.config.ts",
		selected,
		...supplemental,
		"--testNamePattern",
		integrated
			? "^(?!.*browser preparation:)"
			: refunds
				? "step six:|step six commission adjustments"
				: finance
					? "step five:|one percent tour commission"
					: browserUser
						? "browser preparation:"
						: operations
							? "step four:|quotes before cancellation|authorizes trip/check-in matrix"
							: "^(?!.*(?:step four:|step five:|step six:|step seven:|browser preparation:))",
		"--maxWorkers=1",
		"--no-file-parallelism",
		"--reporter=json",
		"--reporter=default",
		`--outputFile=${output}`,
	]
	const startedAt = new Date().toISOString()
	const execution = await new Promise((resolve) =>
		execFile(
			"pnpm",
			args,
			{ cwd: source, env, timeout: 300000, maxBuffer: 8 * 1024 * 1024 },
			(error, stdout, stderr) =>
				resolve({
					exitCode: error ? (error.code ?? "failed") : 0,
					signal: error?.signal ?? null,
					stdout,
					stderr,
				})
		)
	)
	const scrub = (text) => String(text).split(dbUrl).join("[local-database]")
	writeFileSync(
		join(dir, "reservation-tests.log"),
		scrub(execution.stdout) + scrub(execution.stderr),
		{ mode: 0o600 }
	)
	let report
	try {
		report = JSON.parse(readFileSync(output))
	} catch {
		report = {}
	}
	const assessedReport = integrated
		? assessIntegratedTourReport(report, execution.exitCode)
		: assessTourTestReport(report, execution.exitCode, operations, finance, refunds)
	const { cases, selected: assessed, passed: assessedPassed } = assessedReport
	const executed = browserUser
		? cases.filter((item) => item.fullName.includes("browser preparation:"))
		: assessed
	const passed = browserUser
		? execution.exitCode === 0 &&
			report.success === true &&
			executed.length === 1 &&
			executed[0].status === "passed"
		: assessedPassed
	return {
		passed,
		...(integrated
			? { groups: assessedReport.groups, hostedCertified: false, liveMoneyCertified: false }
			: {}),
		exitCode: execution.exitCode,
		signal: execution.signal,
		startedAt,
		finishedAt: new Date().toISOString(),
		tests: executed.length,
		selection: integrated
			? "step-seven-integrated-local-tours"
			: refunds
				? "step-six-refunds-disputes-adjustments"
				: finance
					? "step-five-tour-financial-evidence"
					: browserUser
						? "browser-fixture-preparation"
						: operations
							? "step-four-provider-operations"
							: "step-three-reservations",
		passedTests: cases.filter((item) => item.status === "passed").length,
		cases: cases.map((item) => ({ name: item.fullName, status: item.status })),
		selected,
		supplemental,
		testSha256: hash(readFileSync(join(source, selected))),
		sourceFiles: Object.keys(sources).length,
		sourceIndexSha256: hash(readFileSync(join(dir, "reservation-source-checksums.json"))),
		lockfileSha256: hash(readFileSync(join(source, "pnpm-lock.yaml"))),
		dependencies: "existing-local-node_modules-symlink-not-a-fresh-install",
		authScope:
			"Supabase identity responses stubbed in reservation tests; real local Auth tested separately",
		operationalCredentialsPassed: false,
		newDatabaseOnly: true,
		sourceCopy: "reservation-source",
	}
}
