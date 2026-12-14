import { execFileSync, spawn, spawnSync } from "node:child_process"
import { createServer } from "node:net"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parse } from "dotenv"
import { reservationTestEnvironment } from "./beta-tour-reservations.mjs"

const root = process.cwd()
const id = randomUUID(),
	name = `fastt-support-${id}`
const dir = resolve(root, "artifacts/beta-environments", name)
mkdirSync(join(dir, "private"), { recursive: true, mode: 0o700 })
const report = {
	syntheticOnly: true,
	sharedDatabaseModified: false,
	passed: false,
	resourcesRemoved: false,
}
const password = randomBytes(24).toString("hex")
const docker = (args, input) =>
	execFileSync("docker", args, {
		input,
		encoding: "utf8",
		stdio: ["pipe", "pipe", "pipe"],
		timeout: 120000,
		maxBuffer: 16 * 1024 * 1024,
	})
const hash = (value) => createHash("sha256").update(value).digest("hex")
const fingerprint = (value) => {
	const u = new URL(value)
	return (
		"dbfp_" +
		hash(
			`${u.protocol}//${decodeURIComponent(u.username)}@${u.hostname.toLowerCase()}:${u.port || "default"}${u.pathname}`
		).slice(0, 20)
	)
}
let created = false
const reviewServers = []
try {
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
	if (!prohibited.length) throw Error("Cannot establish prohibited operational destinations")
	const envFile = join(dir, "private", "postgres.env")
	writeFileSync(envFile, `POSTGRES_PASSWORD=${password}\n`, { mode: 0o600 })
	docker([
		"run",
		"-d",
		"--name",
		name,
		"--label",
		`fastt.support-drill=${id}`,
		"--env-file",
		envFile,
		"--publish",
		"127.0.0.1::5432",
		"--memory",
		"512m",
		"--cpus",
		"1",
		"--tmpfs",
		"/var/lib/postgresql/data:rw",
		"postgres:17-alpine",
	])
	created = true
	let ready = false
	for (let attempt = 0; attempt < 40; attempt++) {
		try {
			docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"])
			ready = true
			break
		} catch {
			await new Promise((resolve) => setTimeout(resolve, 500))
		}
	}
	if (!ready) throw Error("Disposable database not ready")
	const port = docker(["port", name, "5432"]).trim().split(":").at(-1)
	const dbUrl = `postgres://postgres:${password}@127.0.0.1:${port}/postgres?sslmode=disable`
	const oldBaseline = execFileSync("git", ["show", "HEAD:db/postgres/0001_initial_schema.sql"], {
		cwd: root,
		encoding: "utf8",
		maxBuffer: 16 * 1024 * 1024,
	})
	docker(["exec", "-i", name, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], oldBaseline)
	// The committed baseline may already contain triage; recreate its pre-migration state only here.
	docker(
		["exec", "-i", name, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1"],
		'DROP TABLE IF EXISTS "ProviderSupportTriageEvent"; DROP TABLE IF EXISTS "ProviderSupportTriage"; DROP TABLE IF EXISTS "TourInventoryIncident";'
	)
	const migration = readFileSync(
		join(root, "db/migrations/2026-12-13_provider_support_triage.sql"),
		"utf8"
	)
	docker(["exec", "-i", name, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], migration)
	const inventoryMigration = readFileSync(
		join(root, "db/migrations/2026-12-14_tour_inventory_incidents.sql"),
		"utf8"
	)
	docker(
		["exec", "-i", name, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1"],
		inventoryMigration
	)
	report.inventoryMigrationSha256 = hash(inventoryMigration)
	report.migrationPassed = true
	report.migrationSha256 = hash(migration)
	const source = join(dir, "source")
	mkdirSync(source)
	for (const folder of ["src", "tests", "db"])
		cpSync(join(root, folder), join(source, folder), { recursive: true })
	for (const file of ["package.json", "pnpm-lock.yaml", "tsconfig.json", "vitest.config.ts"])
		cpSync(join(root, file), join(source, file))
	symlinkSync(join(root, "node_modules"), join(source, "node_modules"), "dir")
	const env = {
		...reservationTestEnvironment({
			dbUrl,
			gateway: "http://127.0.0.1:9999",
			anonKey: "synthetic-only",
			prohibited,
		}),
		FASTT_SUPPORT_TRIAGE_ENABLED: "true",
		FASTT_SUPPORT_REVIEW_FIXTURE_FILE: join(dir, "review-fixture.json"),
	}
	const result = spawnSync(
		"pnpm",
		[
			"exec",
			"vitest",
			"run",
			"tests/integration/provider-support-triage.test.ts",
			"tests/integration/provider-support-channel.test.ts",
			"tests/provider/support-hours.test.ts",
			"tests/ui/support-triage-surface.test.ts",
			"--maxWorkers=1",
			"--no-file-parallelism",
			"--reporter=json",
			`--outputFile=${join(dir, "tests.json")}`,
		],
		{ cwd: source, env, encoding: "utf8", timeout: 180000, maxBuffer: 16 * 1024 * 1024 }
	)
	writeFileSync(
		join(dir, "tests.log"),
		`${result.stdout}\n${result.stderr}`.split(password).join("[redacted]"),
		{ mode: 0o600 }
	)
	const tests = JSON.parse(readFileSync(join(dir, "tests.json"), "utf8"))
	report.passed =
		result.status === 0 &&
		tests.success === true &&
		tests.numPassedTests >= 14 &&
		tests.numPendingTests === 0
	report.tests = tests.numPassedTests
	report.sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()
	report.sources = Object.fromEntries(
		[
			"src/pages/admin/support/index.astro",
			"src/pages/provider/support/index.astro",
			"src/components/support/SupportTriage.astro",
			"src/lib/provider-support-triage.ts",
			"src/lib/provider-support-form.ts",
			"src/lib/support-presentation.ts",
			"src/pages/api/admin/support/[requestId]/triage.ts",
			"tests/ui/support-triage-surface.test.ts",
		].map((file) => [file, hash(readFileSync(join(source, file)))])
	)
	report.rollback = {
		strategy:
			"disable FASTT_SUPPORT_TRIAGE_ENABLED; restore prior application; retain triage tables and history",
		destructiveDownMigration: false,
		featureOffCoveredByIntegrationTest: true,
	}
	report.testSourceSha256 = hash(
		readFileSync(join(source, "tests/integration/provider-support-triage.test.ts"))
	)
	report.limits =
		"local disposable Postgres; Auth responses stubbed; no real mail, hosted certification or money movement"
	if (report.passed && process.argv.includes("--review")) {
		const fixture = JSON.parse(readFileSync(join(dir, "review-fixture.json"), "utf8"))
		if (!/^[0-9a-f-]{36}$/i.test(fixture.variant)) throw Error("Invalid synthetic variant")
		const reviewSql = (sql) =>
			docker(["exec", "-i", name, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], sql)
		reviewSql(
			`INSERT INTO "TourInventoryIncident" ("variantId", "departureDate", "attempts") VALUES ('${fixture.variant}', current_date + 1, 5);`
		)
		cpSync(join(root, "astro.config.mjs"), join(source, "astro.config.mjs"))
		cpSync(join(root, "scripts"), join(source, "scripts"), { recursive: true })
		cpSync(join(root, "public"), join(source, "public"), { recursive: true })
		const urls = {}
		for (const role of ["admin", "provider"]) {
			const host = "127.0.0.1"
			const browserHost = `${role}.fastt-qa.localhost`
			const port = await new Promise((resolve, reject) => {
				const server = createServer()
				server.once("error", reject)
				server.listen(0, host, () => {
					const port = server.address().port
					server.close(() => resolve(port))
				})
			})
			const child = spawn(
				"pnpm",
				["exec", "astro", "dev", "--host", host, "--port", String(port)],
				{
					cwd: source,
					detached: true,
					env: {
						...env,
						NODE_ENV: "development",
						LOCAL_QA_AUTH_ENABLED: "true",
						LOCAL_QA_AUTH_USER_ID: role === "admin" ? fixture.actor : fixture.ownerId,
						LOCAL_QA_AUTH_EMAIL: role === "admin" ? fixture.adminEmail : fixture.ownerEmail,
						INTERNAL_ADMIN_EMAILS: fixture.adminEmail,
						FASTT_INTERNAL_AUTH_ALLOWLIST_FALLBACK: "true",
						FASTT_TOUR_INVENTORY_INCIDENTS_ENABLED: "true",
					},
					stdio: ["ignore", "pipe", "pipe"],
				}
			)
			reviewServers.push(child)
			child.stdout.on("data", (data) =>
				writeFileSync(join(dir, `${role}-portal.log`), data, { flag: "a", mode: 0o600 })
			)
			child.stderr.on("data", (data) =>
				writeFileSync(join(dir, `${role}-portal.log`), data, { flag: "a", mode: 0o600 })
			)
			urls[role] =
				`http://${browserHost}:${port}/${role === "admin" ? "admin" : "provider"}/support?${role === "admin" ? "status=all&" : ""}request=${fixture.requestId}`
		}
		report.review = { urls, auth: "synthetic local QA only; no real account access" }
		writeFileSync(join(dir, "review.json"), JSON.stringify(report.review, null, 2), { mode: 0o600 })
		console.log(JSON.stringify({ reviewReady: true, urls, report: join(dir, "report.json") }))
		process.stdin.resume()
		const keepAlive = setInterval(() => {}, 1000)
		try {
			for await (const input of process.stdin) {
				if (String(input).trim() !== "restore") break
				reviewSql(
					`INSERT INTO "EffectiveAvailability" (id,"variantId",date,"totalUnits","heldUnits","bookedUnits","availableUnits","computedAt") VALUES ('${randomUUID()}','${fixture.variant}',current_date + 1,2,0,0,2,now());`
				)
				console.log(JSON.stringify({ syntheticAvailabilityRestored: true }))
			}
		} finally {
			clearInterval(keepAlive)
			process.stdin.pause()
		}
	}
} catch (error) {
	report.error =
		error instanceof Error ? error.message.split(password).join("[redacted]") : "drill_failed"
	process.exitCode = 1
} finally {
	for (const child of reviewServers) {
		try {
			process.kill(-child.pid, "SIGTERM")
		} catch {
			child.kill("SIGTERM")
		}
	}
	if (created) {
		try {
			docker(["rm", "-f", name])
			report.resourcesRemoved = true
		} catch {
			process.exitCode = 1
		}
	}
	writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 })
	console.log(
		JSON.stringify({
			passed: report.passed,
			resourcesRemoved: report.resourcesRemoved,
			report: join(dir, "report.json"),
		})
	)
	if (!report.passed) process.exitCode = 1
}
