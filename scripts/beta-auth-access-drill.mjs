import { execFile, execFileSync } from "node:child_process"
import { randomUUID, randomBytes, createHmac, createHash } from "node:crypto"
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs"
import { resolve, join } from "node:path"
import { createServer } from "node:http"
import { preparePortalObjects, startRestoredPortal } from "./beta-portal-recovery.mjs"
import { tourRehearsalFixture, assertRehearsalEnvironment } from "./beta-tour-rehearsal.mjs"
import { runTourReservationTests, integratedTourVerdict } from "./beta-tour-reservations.mjs"

const root = process.cwd()
const id = randomUUID()
const prefix = `fastt-auth-drill-${id}`
const dir = resolve(root, "artifacts/beta-environments", `auth-access-${id}`)
const privateDir = join(dir, "private")
mkdirSync(privateDir, { recursive: true, mode: 0o700 })
const authImage =
	"supabase/gotrue@sha256:1736a63078f5922b198c4cbe50f80ab9a2d3b54fe8b7b6cfb2e9dc5dbbc12c6b"
const password = randomBytes(32).toString("hex")
const jwtSecret = randomBytes(40).toString("hex")
const dbPassword = randomBytes(32).toString("hex")
const actionToken = randomBytes(32).toString("hex")
const containers = []
const catalogBenchmarkMode = process.argv.includes("--catalog-benchmark")
const catalogBrowserMode = process.argv.includes("--catalog-browser")
const portalMode = catalogBenchmarkMode || catalogBrowserMode || process.argv.includes("--portal")
const reservationMode = process.argv.includes("--tour-reservations")
const operationsMode = process.argv.includes("--tour-operations")
const tourBrowserMode = process.argv.includes("--tour-browser")
const financeMode = process.argv.includes("--tour-finance")
const refundsMode = process.argv.includes("--tour-refunds")
const integratedMode = process.argv.includes("--tour-integrated")
const tourMode =
	process.argv.includes("--tour-rehearsal") ||
	reservationMode ||
	operationsMode ||
	tourBrowserMode ||
	financeMode ||
	refundsMode ||
	integratedMode
if (tourMode && portalMode) throw Error("Tour preparation does not enable the recovery portal")
if (
	[
		reservationMode,
		operationsMode,
		tourBrowserMode,
		financeMode,
		refundsMode,
		integratedMode,
	].filter(Boolean).length > 1
)
	throw Error("Select one tour test mode per isolated run")
let portalChild
let networkCreated = false,
	server,
	bridge,
	stopping = false
const started = performance.now()
let stage = "initialization"
const report = {
	version: 1,
	startedAt: new Date().toISOString(),
	syntheticOnly: true,
	operationalConnectionsLoaded: false,
	networkExternalEgressBlocked: false,
	publishedPortsLoopbackOnly: true,
	authImage,
	checks: {},
	fullApplicationRecoveryVerified: false,
	hostedConfigurationRecoveryVerified: false,
	applicationAuthorizationVerified: false,
	phaseTwoComplete: false,
}
const save = () =>
	writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 })
async function docker(args, input) {
	return new Promise((res, rej) => {
		const child = execFile(
			"docker",
			args,
			{ maxBuffer: 8 * 1024 * 1024, timeout: 120000 },
			(error, stdout, stderr) => {
				if (error) {
					let safe = stderr || ""
					for (const value of [password, dbPassword, jwtSecret, actionToken])
						safe = safe.split(value).join("[redacted]")
					report.lastDockerFailure = { command: args[0], detail: safe.slice(0, 1500) }
					rej(new Error("Docker step failed"))
				} else res(stdout.trim())
			}
		)
		child.stdin.end(input)
	})
}
async function waitFor(check) {
	for (let i = 0; i < 90; i++) {
		try {
			if (await check()) return
		} catch {
			/* Readiness is bounded and retried. */
		}
		await new Promise((r) => setTimeout(r, 500))
	}
	throw new Error("Readiness timeout")
}
async function pg(name, sql) {
	return docker(["exec", "-i", name, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-At"], sql)
}
async function database(name) {
	containers.push(name)
	const env = join(privateDir, `${name}.env`)
	writeFileSync(env, `POSTGRES_PASSWORD=${dbPassword}\n`, { mode: 0o600 })
	await docker([
		"run",
		"-d",
		"--name",
		name,
		"--label",
		`fastt.recovery=${id}`,
		"--network",
		prefix,
		"--env-file",
		env,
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
	await waitFor(async () =>
		(await docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"])).includes(
			"accepting connections"
		)
	)
}
async function auth(name, databaseName) {
	containers.push(name)
	const env = join(privateDir, `${name}.env`)
	writeFileSync(
		env,
		Object.entries({
			GOTRUE_API_HOST: "0.0.0.0",
			GOTRUE_API_PORT: "9999",
			API_EXTERNAL_URL: "http://127.0.0.1",
			GOTRUE_SITE_URL: "http://127.0.0.1",
			GOTRUE_DB_DRIVER: "postgres",
			GOTRUE_DB_DATABASE_URL: `postgres://postgres:${dbPassword}@${databaseName}:5432/postgres?sslmode=disable`,
			GOTRUE_JWT_SECRET: jwtSecret,
			GOTRUE_JWT_AUD: "authenticated",
			GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated",
			GOTRUE_JWT_ADMIN_ROLES: "service_role",
			GOTRUE_EXTERNAL_EMAIL_ENABLED: "true",
			GOTRUE_MAILER_AUTOCONFIRM: "true",
			GOTRUE_DISABLE_SIGNUP: "false",
		})
			.map(([k, v]) => `${k}=${v}`)
			.join("\n") + "\n",
		{ mode: 0o600 }
	)
	await docker([
		"run",
		"-d",
		"--name",
		name,
		"--label",
		`fastt.recovery=${id}`,
		"--network",
		prefix,
		"--env-file",
		env,
		"--publish",
		"127.0.0.1::9999",
		"--memory",
		"256m",
		"--cpus",
		"1",
		authImage,
	])
	const port = (await docker(["port", name, "9999/tcp"])).split(":").at(-1)
	const url = `http://127.0.0.1:${port}`
	await waitFor(async () => (await fetch(url + "/health")).ok)
	return url
}
async function request(url, path, body) {
	const res = await fetch(url + path, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	})
	const result = await res.json()
	if (!res.ok) {
		report.authFailureStatus = res.status
		report.authFailureCode = typeof result.error_code === "string" ? result.error_code : null
		throw new Error("Synthetic Auth request failed")
	}
	return result
}
const listen = (app) =>
	new Promise((res) =>
		app.listen(0, "127.0.0.1", () => res(`http://127.0.0.1:${app.address().port}`))
	)
async function cleanup() {
	if (stopping) return
	stopping = true
	server?.close()
	bridge?.close()
	if (portalChild && portalChild.exitCode === null) {
		portalChild.kill("SIGTERM")
		await new Promise((resolve) => portalChild.once("exit", resolve))
	}
	if (existsSync(join(privateDir, "portal.log"))) {
		let log = readFileSync(join(privateDir, "portal.log"), "utf8")
		for (const value of [password, dbPassword, jwtSecret, actionToken])
			log = log.split(value).join("[redacted]")
		log = log.replace(/(?:https?|postgres(?:ql)?):\/\/[^\s"'<>]+/g, "[local-endpoint]")
		writeFileSync(join(dir, "portal-runtime.log"), log, { mode: 0o600 })
	}
	for (const name of [...containers].reverse()) await docker(["rm", "-f", name]).catch(() => {})
	if (networkCreated) await docker(["network", "rm", prefix]).catch(() => {})
	rmSync(privateDir, { recursive: true, force: true })
	try {
		const remainingContainers = await docker([
			"ps",
			"-aq",
			"--filter",
			`label=fastt.recovery=${id}`,
		])
		const remainingNetworks = await docker([
			"network",
			"ls",
			"-q",
			"--filter",
			`label=fastt.recovery=${id}`,
		])
		report.resourcesRemoved = remainingContainers === "" && remainingNetworks === ""
	} catch {
		report.resourcesRemoved = false
	}
	if (!report.resourcesRemoved) report.result = "failed"
	if (integratedMode) report.integratedVerdict = integratedTourVerdict(report)
	report.finishedAt = new Date().toISOString()
	save()
}
process.on("SIGINT", () => void cleanup().then(() => process.exit(0)))
process.on("SIGTERM", () => void cleanup().then(() => process.exit(0)))
try {
	await docker([
		"network",
		"create",
		"--driver",
		"bridge",
		"--label",
		`fastt.recovery=${id}`,
		prefix,
	])
	networkCreated = true
	stage = "source-database"
	await database(prefix + "-source")
	await pg(
		prefix + "-source",
		"CREATE SCHEMA auth; ALTER ROLE postgres SET search_path = auth, public;"
	)
	stage = "source-auth"
	const source = await auth(prefix + "-auth-source", prefix + "-source")
	const users = []
	for (const role of ["provider", "administrator"]) {
		stage = "source-signup-" + role
		const email = `${role}@recovery.example.test`
		const account = await request(source, "/signup", { email, password })
		const login = await request(source, "/token?grant_type=password", { email, password })
		const userId = account.user?.id ?? account.id
		if (!userId || login.user?.id !== userId) throw new Error("Source identity mismatch")
		users.push({ email, id: userId, role })
	}
	await pg(
		prefix + "-source",
		"SET search_path = public;\n" +
			readFileSync(join(root, "db/postgres/0001_initial_schema.sql"), "utf8")
	)
	for (const user of users)
		await pg(
			prefix + "-source",
			`INSERT INTO public."User" (id, email) VALUES ('${user.id}', '${user.email}');`
		)
	const providerId = randomUUID()
	const roleId = randomUUID()
	await pg(
		prefix + "-source",
		`
		INSERT INTO public."Provider" (id, "displayName", "accountPurpose", "dataClassification") VALUES ('${providerId}', 'Proveedor sintetico de recuperacion', 'internal_qa', 'fixture');
		INSERT INTO public."ProviderUser" (id, "providerId", "userId", role) VALUES ('${randomUUID()}', '${providerId}', '${users[0].id}', 'owner');
		INSERT INTO public."InternalRole" (id, key, label) VALUES ('${roleId}', 'recovery-reviewer', 'Revisor sintetico');
		INSERT INTO public."InternalPermission" (key, label) VALUES ('internal.admin.access', 'Acceso de prueba');
		INSERT INTO public."InternalRolePermission" ("roleId", "permissionKey") VALUES ('${roleId}', 'internal.admin.access');
		INSERT INTO public."InternalUserRole" (id, "userId", "roleId") VALUES ('${randomUUID()}', '${users[1].id}', '${roleId}');
	`
	)
	let objects
	let tourFixture
	if (tourMode) {
		stage = "tour-preparation-fixtures"
		tourFixture = tourRehearsalFixture(providerId)
		await pg(prefix + "-source", tourFixture.sql)
		report.tourRehearsal = {
			sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], {
				cwd: root,
				encoding: "utf8",
			}).trim(),
			sourceFiles: Object.fromEntries(
				[
					"scripts/beta-auth-access-drill.mjs",
					"scripts/beta-auth-restored-user.ts",
					"scripts/beta-tour-rehearsal.mjs",
					"db/postgres/0001_initial_schema.sql",
					"src/lib/auth/requireProvider.ts",
					"src/lib/auth/internal-authorization.ts",
				].map((path) => [
					path,
					createHash("sha256")
						.update(readFileSync(join(root, path)))
						.digest("hex"),
				])
			),
			step: 2,
			syntheticOnly: true,
			currency: "BOB",
			unitPrice: 100,
			capacity: 2,
			classification: "fixture",
			publicationState: "draft",
			salesEnabled: false,
			fixtureIds: tourFixture.ids,
			financialTermsApproved: false,
			permissionsScope:
				"provider-membership-limited-reviewer-not-booking-or-financial-authorization",
		}
	}
	if (portalMode) {
		stage = "portal-source-fixtures"
		if (catalogBenchmarkMode || catalogBrowserMode) {
			for (let index = 0; index < 2; index++) {
				await pg(prefix + "-source", tourRehearsalFixture(providerId).sql)
			}
		}
		await pg(
			prefix + "-source",
			`
		INSERT INTO public."InternalPermission" (key,label) VALUES ('provider.compliance.read','Consulta sintetica');
		INSERT INTO public."InternalRolePermission" ("roleId","permissionKey") VALUES ('${roleId}','provider.compliance.read');
		`
		)
		objects = await preparePortalObjects({
			docker,
			prefix,
			containers,
			root,
			pg,
			providerId,
			id,
			waitFor,
			objectSecret: randomBytes(32).toString("hex"),
		})
	}
	stage = "backup"
	const dump = await docker([
		"exec",
		prefix + "-source",
		"pg_dump",
		"-U",
		"postgres",
		"--no-owner",
		"--no-acl",
		"--clean",
		"--if-exists",
	])
	report.syntheticDumpSha256 = createHash("sha256").update(dump).digest("hex")
	await docker(["stop", prefix + "-auth-source", prefix + "-source"])
	if (objects) await docker(["stop", objects.sourceName])
	const recoveryStart = performance.now()
	stage = "restore"
	await database(prefix + "-restored")
	await pg(prefix + "-restored", dump)
	await pg(prefix + "-restored", "ALTER ROLE postgres SET search_path = auth, public;")
	stage = "restored-auth"
	const restored = await auth(prefix + "-auth-restored", prefix + "-restored")
	// Fastt expects the gateway prefix; this loopback-only bridge supplies no external routes.
	bridge = createServer(async (req, res) => {
		try {
			if (!req.url?.startsWith("/auth/v1/") || !["GET", "POST"].includes(req.method)) {
				res.writeHead(404).end()
				return
			}
			const chunks = []
			for await (const chunk of req) chunks.push(chunk)
			const response = await fetch(restored + req.url.slice("/auth/v1".length), {
				method: req.method,
				headers: {
					"authorization": req.headers.authorization ?? "",
					"Content-Type": req.headers["content-type"] ?? "application/json",
				},
				body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
			})
			res.writeHead(response.status, { "Content-Type": "application/json" })
			res.end(await response.text())
		} catch {
			res.writeHead(503).end()
		}
	})
	const gateway = await listen(bridge)
	const dbPort = (await docker(["port", prefix + "-restored", "5432/tcp"])).split(":").at(-1)
	const dbUrl = `postgres://postgres:${dbPassword}@127.0.0.1:${dbPort}/postgres?sslmode=disable`
	const payload = Buffer.from(
		JSON.stringify({ role: "anon", exp: Math.floor(Date.now() / 1000) + 3600 })
	).toString("base64url")
	const header = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url")
	const unsigned = `${header}.${payload}`
	const anonKey = `${unsigned}.${createHmac("sha256", jwtSecret).update(unsigned).digest("base64url")}`
	async function verify(token, expectedId, expectedRole) {
		const env = {
			PATH: process.env.PATH,
			HOME: process.env.HOME,
			NODE_ENV: "production",
			FASTT_DATA_ENV: "staging",
			SUPABASE_URL: gateway,
			SUPABASE_ANON_KEY: anonKey,
			SUPABASE_DB_POOLER_URL: dbUrl,
			DIRECT_URL: dbUrl,
			LOCAL_QA_AUTH_ENABLED: "false",
			FASTT_INTERNAL_AUTH_ALLOWLIST_FALLBACK: "false",
			...(tourMode
				? {
						EMAIL_PROVIDER: "log",
						FASTT_DOCUMENT_PIPELINE_ENABLED: "false",
						FASTT_ENABLE_LIVE_MONEY_MOVEMENT: "false",
					}
				: {}),
		}
		if (tourMode) assertRehearsalEnvironment(env)
		await new Promise((res, rej) => {
			const child = execFile(
				process.execPath,
				["--import", "tsx", "scripts/beta-auth-restored-user.ts"],
				{ cwd: root, env, timeout: 30000 },
				(error, stdout) =>
					error || !JSON.parse(stdout || "{}").passed
						? rej(new Error("Fastt identity verification failed"))
						: res()
			)
			child.stdin.end(JSON.stringify({ token, expectedId, expectedRole, providerId }))
		})
	}
	stage = "access-verification"
	for (const user of users) {
		const login = await request(restored, "/token?grant_type=password", {
			email: user.email,
			password,
		})
		if (login.user.id !== user.id) throw new Error("Restored identity mismatch")
		await verify(login.access_token, user.id, user.role)
		report.checks[user.role + "IdentityRestored"] = true
		report.checks[user.role + "AuthorizationRestored"] = true
	}
	await verify(null, null)
	report.checks.anonymousDenied = true
	await verify("invalid-token", null)
	report.checks.invalidTokenDenied = true
	const wrong = await fetch(restored + "/token?grant_type=password", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ email: users[0].email, password: randomBytes(32).toString("hex") }),
	})
	if (wrong.ok) throw new Error("Wrong password accepted")
	report.checks.wrongPasswordDenied = true
	report.restoredAccessSeconds = Number(((performance.now() - recoveryStart) / 1000).toFixed(2))
	report.preparationSeconds = Number(((performance.now() - started) / 1000).toFixed(2))
	report.result = "passed"
	delete report.lastDockerFailure
	report.checks.providerDeniedAdmin = true
	report.checks.administratorDeniedProvider = true
	report.checks.bothDeniedPayoutRelease = true
	report.checks.legacyAllowlistDisabled = true
	report.authorizationScope =
		"provider-membership-and-limited-internal-iam-no-mfa-or-other-permissions"
	report.rtoObjectiveSeconds = 86400
	report.scope = "synthetic-auth-and-basic-authorization-not-full-application"
	if (tourMode) {
		stage = "tour-preparation-verification"
		const checks = JSON.parse(await pg(prefix + "-restored", tourFixture.verificationSql))
		if (!Object.keys(checks).length || Object.values(checks).some((value) => value !== true))
			throw Error("Synthetic tour preparation failed")
		report.tourRehearsal.checks = checks
		report.tourRehearsal.destinations = {
			database: "disposable-local-postgres",
			auth: "disposable-local-gotrue",
			files: "unconfigured-no-documents",
			cache: "no-external-credentials",
			email: "log",
			liveMoney: "disabled",
		}
		report.tourRehearsal.stepTwoPassed = true
		report.scope = "phase-four-step-two-local-synthetic-preparation-not-reservation-certification"
		if (
			reservationMode ||
			operationsMode ||
			tourBrowserMode ||
			financeMode ||
			refundsMode ||
			integratedMode
		) {
			stage = "tour-reservation-tests"
			report.operationalIdentitiesReadInParentForIsolation = true
			const result = await runTourReservationTests({
				root,
				dir,
				dbUrl,
				gateway,
				anonKey,
				operations: operationsMode,
				finance: financeMode,
				refunds: refundsMode,
				integrated: integratedMode,
				browserUser: tourBrowserMode ? users.find((user) => user.role === "provider") : undefined,
			})
			report[
				integratedMode
					? "integratedTests"
					: refundsMode
						? "refundTests"
						: financeMode
							? "financeTests"
							: operationsMode
								? "operationTests"
								: "reservationTests"
			] = result
			report.scope = integratedMode
				? "phase-four-step-seven-integrated-local-tours-not-hosted-or-live-money"
				: refundsMode
					? "phase-four-step-six-local-refunds-disputes-adjustments-not-money-or-fiscal-credit"
					: financeMode
						? "phase-four-step-five-local-tour-financial-evidence-not-money-or-accrual"
						: operationsMode
							? "phase-four-step-four-local-tour-operations-guest-cancellation-log-notifications-not-hosted"
							: "phase-four-step-three-local-tour-reservation-integration-not-hosted-ui"
			if (!result.passed) throw Error("Tour integration tests failed")
		}
		if (tourBrowserMode) {
			stage = "tour-browser-portal"
			await pg(prefix + "-restored", tourFixture.calendarSql)
			const { bookingId } = JSON.parse(readFileSync(join(dir, "browser-booking.json")))
			const portal = await startRestoredPortal({
				root,
				privateDir,
				dbUrl,
				gateway,
				anonKey,
				users,
				password,
				report,
				tourBookingId: bookingId,
				storage: { endpoint: "http://127.0.0.1:1", objectSecret: randomBytes(24).toString("hex") },
				waitFor,
				onChild: (child) => {
					portalChild = child
				},
			})
			server = createServer(async (req, res) => {
				res.setHeader("Cache-Control", "no-store")
				if (req.method === "GET" && req.url === "/") {
					res.setHeader("Content-Type", "text/html; charset=utf-8")
					res.end(
						`<!doctype html><html lang="es"><title>Ensayo local de cancelacion</title><h1>Fastt: ensayo sintetico local</h1><p>No uses credenciales reales.</p><form method="post" action="/enter"><input type="hidden" name="token" value="${actionToken}"><button>Entrar a la reserva de prueba</button></form></html>`
					)
					return
				}
				if (req.method !== "POST" || req.url !== "/enter") {
					res.writeHead(404).end()
					return
				}
				let body = ""
				for await (const chunk of req) {
					body += chunk
					if (body.length > 4096) {
						res.writeHead(413).end()
						return
					}
				}
				if (new URLSearchParams(body).get("token") !== actionToken) {
					res.writeHead(403).end()
					return
				}
				try {
					const session = await portal.login("provider")
					res.writeHead(302, {
						"Location": portal.url + portal.tripPath,
						"Set-Cookie": session.cookies,
					})
					res.end()
				} catch {
					res.writeHead(500).end("Ensayo no disponible")
				}
			})
			const url = await listen(server)
			report.scope = "local-browser-tour-cancellation-synthetic-no-email"
			report.browserUrl = url
			save()
			console.log(
				JSON.stringify({ ready: true, url, report: join(dir, "report.json"), syntheticOnly: true })
			)
			await new Promise((resolve) => setTimeout(resolve, 20 * 60_000))
		}
		await cleanup()
		if (!report.resourcesRemoved) throw Error("Tour cleanup verification failed")
		console.log(
			JSON.stringify({ passed: true, report: join(dir, "report.json"), resourcesRemoved: true })
		)
	} else {
		let portal
		if (portalMode) {
			stage = "portal-recovery"
			const storage = await objects.restore()
			portal = await startRestoredPortal({
				root,
				privateDir,
				dbUrl,
				gateway,
				anonKey,
				storage,
				users,
				password,
				report,
				waitFor,
				onChild: (child) => {
					portalChild = child
				},
			})
			report.localPortalRecoveryVerified = true
			report.portalRecoverySeconds = Number(((performance.now() - recoveryStart) / 1000).toFixed(2))
			report.scope = "local-real-portal-synthetic-restoration-not-hosted-disaster-recovery"
		}
		save()
		server = createServer(async (req, res) => {
			res.setHeader("Cache-Control", "no-store")
			res.setHeader("X-Frame-Options", "DENY")
			try {
				if (req.method === "POST" && req.url === "/login") {
					let body = ""
					for await (const part of req) {
						body += part
						if (body.length > 4096) throw Error("Too large")
					}
					const form = new URLSearchParams(body)
					if (form.get("token") !== actionToken) {
						res.writeHead(403).end()
						return
					}
					const user = users.find((u) => u.role === form.get("role"))
					if (!user) throw Error("Invalid role")
					if (portal) {
						const session = await portal.login(user.role)
						res.writeHead(302, {
							"Location": portal.url + session.destination,
							"Set-Cookie": session.cookies,
						})
						res.end()
						return
					}
					const login = await request(restored, "/token?grant_type=password", {
						email: user.email,
						password,
					})
					await verify(login.access_token, user.id, user.role)
					report.checks[user.role + "BrowserEntry"] = true
					save()
					res.setHeader("Content-Type", "text/html; charset=utf-8")
					res.end(
						page(
							`<h1>Acceso comprobado</h1><p>Identidad sintética: ${user.role === "provider" ? "proveedor" : "administrador"}.</p><p>Identidad y permisos básicos restaurados: correctos. El proveedor no accede a Administración; el revisor no accede al negocio como proveedor. Ninguno puede liberar desembolsos.</p><p>Esta prueba no acredita MFA, otros permisos ni el portal completo.</p><a href="/">Volver</a>`
						)
					)
					return
				}
				if (req.method !== "GET" || req.url !== "/") {
					res.writeHead(404).end()
					return
				}
				res.setHeader("Content-Type", "text/html; charset=utf-8")
				res.end(
					page(
						`<h1>Acceso después de restaurar</h1><p>Ensayo local con cuentas sintéticas. No uses tus credenciales reales.</p><p>El origen está detenido. Ambas entradas usan el servicio de autenticación restaurado.</p>${users.map((u) => `<form method="post" action="/login"><input type="hidden" name="token" value="${actionToken}"><input type="hidden" name="role" value="${u.role}"><button>Entrar como ${u.role === "provider" ? "proveedor" : "administrador"} de prueba</button></form>`).join("")}<p>Este acceso no abre el portal operativo ni certifica sus permisos.</p>`
					)
				)
			} catch {
				res
					.writeHead(500)
					.end("El ensayo no pudo validar el acceso. No se modificaron cuentas reales.")
			}
		})
		if (catalogBenchmarkMode) {
			stage = "catalog-benchmark"
			const provider = await portal.login("provider")
			const routes = [
				["/dashboard", "Proveedor sintetico de recuperacion"],
				["/catalog/tours", "Tour sintetico fase cuatro"],
			]
			report.catalogBenchmark = {
				metric: "local-authenticated-http-full-body-ms-not-browser",
				draftTours: 2,
				samples: [],
			}
			for (const [path, expected] of routes) {
				for (let run = 0; run < 5; run++) {
					const start = performance.now()
					const response = await fetch(portal.url + path, {
						headers: { cookie: provider.header },
						redirect: "manual",
						signal: AbortSignal.timeout(30_000),
					})
					const body = await response.text()
					if (!response.ok || !body.includes(expected)) throw Error("Portal benchmark failed")
					const serverTiming = response.headers.get("server-timing")
					if (path === "/dashboard" && !serverTiming?.includes("dashboard_governance_snapshot;"))
						throw Error("Portal benchmark missing dashboard stage timings")
					report.catalogBenchmark.samples.push({
						path,
						fullBodyMs: Math.round(performance.now() - start),
						serverTiming,
					})
				}
			}
			save()
			await cleanup()
			if (!report.resourcesRemoved) throw Error("Portal benchmark cleanup failed")
			console.log(JSON.stringify({ passed: true, report: join(dir, "report.json") }))
		}
		const url = catalogBenchmarkMode ? null : await listen(server)
		if (url) {
			report.browserUrl = url
			save()
			console.log(
				JSON.stringify({ ready: true, url, report: join(dir, "report.json"), syntheticOnly: true })
			)
		}
		function page(content) {
			return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ensayo de recuperación · Fastt</title><style>body{font:16px system-ui;color:#20282b;background:#f4f6f7;margin:0}main{max-width:640px;margin:64px auto;padding:32px;background:white;border:1px solid #d9e0e2;border-radius:8px}h1{font-size:26px}p{line-height:1.6}button{padding:12px 18px;margin:8px 0;background:#126952;color:white;border:0;border-radius:6px;cursor:pointer;font:inherit}a{color:#126952}@media(max-width:700px){main{margin:16px;padding:20px}}</style><main><small>Fastt · Entorno sintético restaurado</small>${content}</main></html>`
		}
	}
} catch (error) {
	report.result = "failed"
	if (error instanceof Error && /^(Portal |Readiness timeout)/.test(error.message))
		report.failure = error.message
	report.failedStage = stage
	save()
	await cleanup()
	console.error(
		JSON.stringify({ ready: false, failedStage: stage, report: join(dir, "report.json") })
	)
	process.exitCode = 1
}
