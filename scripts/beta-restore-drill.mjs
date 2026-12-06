import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto"
import {
	createReadStream,
	createWriteStream,
	readFileSync,
	writeFileSync,
	mkdirSync,
	openSync,
	closeSync,
	unlinkSync,
	existsSync,
} from "node:fs"
import { resolve, join } from "node:path"
import { spawn, execFileSync } from "node:child_process"
import { pipeline } from "node:stream/promises"
import { parse } from "dotenv"
import postgres from "postgres"
import {
	fingerprint,
	postgresResource,
	assertSafeRestoreTarget,
	restorationChecksumSql,
	recoveryConnectionFailure,
} from "./beta-environment-audit.mjs"

const runId = randomUUID().replaceAll("-", "")
const root = process.cwd(),
	dir = resolve(root, "artifacts/beta-environments", "restore-" + runId)
const name = "fastt-phase2-restore-" + runId
const database = "fastt_restore_" + runId
const role = "restore_certifier"
const env = parse(readFileSync(join(root, ".env")))
const sourceUrl = env.DIRECT_URL || env.SUPABASE_DB_POOLER_URL || env.DATABASE_URL
if (!sourceUrl) throw Error("Source database not configured")
const source = postgresResource(sourceUrl)
if (source.local)
	throw Error("Select the configured remote source, never reuse an existing local fixture database")
const docker = (...args) =>
	execFileSync("docker", args, {
		encoding: "utf8",
		stdio: ["pipe", "pipe", "pipe"],
		maxBuffer: 32 * 1024 * 1024,
	})
const ident = (value) => '"' + value.replaceAll('"', '""') + '"'
const digest = (data) => createHash("sha256").update(data).digest("hex")
const report = {
	version: 1,
	startedAt: new Date().toISOString(),
	sourceResource: source.resource,
	sourceReadOnly: false,
	sourceWriteDenied: false,
	scope: ["public", "auth"],
	excludes: [
		"R2 objects",
		"Supabase project settings, SMTP, OAuth and signing keys",
		"other managed schemas",
		"hosting state",
		"cache contents",
	],
	targetNetworkIsolated: false,
	backupEncrypted: false,
	restored: false,
	dataIntegrity: false,
	schemaInventoryIntegrity: false,
	phaseTwoComplete: false,
	recoveryObjectivesAccepted: false,
	rpoMaximumLossSeconds: null,
	secretsIncludedInReport: false,
}
mkdirSync(dir, { recursive: true, mode: 0o700 })
const rawDump = join(dir, "database.private.dump")
const encryptedDump = join(dir, "database.dump.aes256gcm")
const keys = join(root, "artifacts/beta-environments/keys")
mkdirSync(keys, { recursive: true, mode: 0o700 })
const keyPath = join(keys, runId + ".key")
const sql = postgres(sourceUrl, {
	max: 1,
	connect_timeout: 20,
	idle_timeout: 5,
	onnotice: () => {},
	connection: {
		application_name: "fastt-phase2-readonly",
		default_transaction_read_only: "on",
		statement_timeout: "120000",
		timezone: "UTC",
		datestyle: "ISO, MDY",
	},
})
let ownsContainer = false
let stage = "source-readonly-check"
const localSql = (query) =>
	docker(
		"exec",
		"-i",
		name,
		"psql",
		"-X",
		"-v",
		"ON_ERROR_STOP=1",
		"-U",
		role,
		"-d",
		database,
		"-t",
		"-A",
		"-c",
		query
	).trim()
function waitProcess(child) {
	return new Promise((resolveExit, reject) => {
		child.on("error", () => reject(Error("Child process failed to start")))
		child.on("close", (code) =>
			code === 0 ? resolveExit() : reject(Error("Database utility failed with exit " + code))
		)
	})
}
try {
	let tables, roles, signatures
	const backupStart = performance.now()
	await sql.begin("isolation level repeatable read read only", async (tx) => {
		const [mode] = await tx.unsafe("SHOW transaction_read_only")
		if (mode.transaction_read_only !== "on") throw Error("Source transaction is not read-only")
		report.sourceReadOnly = true
		// Export before the negative-write savepoint: ROLLBACK TO leaves a subtransaction open.
		stage = "source-snapshot"
		const [snapshot] = await tx.unsafe(
			"SELECT pg_export_snapshot() AS id, current_timestamp AS captured_at, current_setting('server_version_num') AS server_version"
		)
		try {
			await tx.savepoint(async (sp) =>
				sp.unsafe(`CREATE TABLE public.${ident("fastt_phase2_forbidden_" + runId)} (id integer)`)
			)
			throw Error("Source write protection failed")
		} catch (error) {
			if (error.code !== "25006") throw error
			report.sourceWriteDenied = true
		}
		stage = "source-inventory"
		if (Number(snapshot.server_version) >= 180000)
			throw Error("PostgreSQL client 17 cannot back up this server version")
		report.snapshotAt = new Date(snapshot.captured_at).toISOString()
		report.serverMajor = Math.floor(Number(snapshot.server_version) / 10000)
		tables = await tx.unsafe(
			"SELECT n.nspname AS schema, c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','auth') AND c.relkind IN ('r','p') ORDER BY n.nspname,c.relname"
		)
		roles = await tx.unsafe("SELECT rolname FROM pg_roles WHERE rolname NOT LIKE 'pg_%'")
		signatures = await tx.unsafe(
			"SELECT n.nspname AS schema, c.relname AS name, a.attname AS column, pg_catalog.format_type(a.atttypid,a.atttypmod) AS type FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','auth') AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY n.nspname,c.relname,a.attnum"
		)
		report.sourceTables = []
		stage = "source-checksums"
		for (const table of tables) {
			const [row] = await tx.unsafe(restorationChecksumSql(table.schema, table.name, signatures))
			report.sourceTables.push({
				table: fingerprint("table", table.schema + "." + table.name),
				rows: row.rows,
				checksum: row.checksum,
			})
		}
		const u = new URL(sourceUrl)
		const input = [
			u.hostname,
			u.port || "5432",
			decodeURIComponent(u.username),
			decodeURIComponent(u.password),
			decodeURIComponent(u.pathname.slice(1)) || "postgres",
		]
		if (input.some((value) => /[\r\n]/.test(value)))
			throw Error("Unsupported multiline connection parameter")
		const fd = openSync(rawDump, "wx", 0o600)
		stage = "source-dump"
		try {
			const client = spawn(
				"docker",
				[
					"run",
					"--rm",
					"-i",
					"--label",
					"fastt.phase2-client=" + runId,
					"postgres:17-alpine",
					"sh",
					"-c",
					'IFS= read -r PGHOST; IFS= read -r PGPORT; IFS= read -r PGUSER; IFS= read -r PGPASSWORD; IFS= read -r PGDATABASE; export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE; export PGSSLMODE=require PGOPTIONS="-c default_transaction_read_only=on"; exec pg_dump --format=custom --schema=public --schema=auth --extension=unaccent --extension=pg_trgm --no-owner --no-acl --snapshot="$1"',
					"sh",
					snapshot.id,
				],
				{ stdio: ["pipe", fd, "pipe"] }
			)
			client.stderr.resume()
			const complete = waitProcess(client)
			client.stdin.end(input.join("\n") + "\n")
			await complete
		} finally {
			closeSync(fd)
		}
	})
	report.backupSeconds = Number(((performance.now() - backupStart) / 1000).toFixed(2))
	stage = "backup-encryption"
	report.plaintextBackupSha256 = digest(readFileSync(rawDump))
	const key = randomBytes(32),
		iv = randomBytes(12)
	writeFileSync(keyPath, key, { flag: "wx", mode: 0o600 })
	const cipher = createCipheriv("aes-256-gcm", key, iv)
	await pipeline(
		createReadStream(rawDump),
		cipher,
		createWriteStream(encryptedDump, { flags: "wx", mode: 0o600 })
	)
	report.encryption = {
		algorithm: "aes-256-gcm",
		iv: iv.toString("hex"),
		tag: cipher.getAuthTag().toString("hex"),
		recoveryKeyStoredSeparately: true,
	}
	report.encryptedBackupSha256 = digest(readFileSync(encryptedDump))
	report.backupEncrypted = true
	unlinkSync(rawDump)
	const recoveryStart = performance.now()
	stage = "target-initialization"
	docker(
		"run",
		"-d",
		"--rm",
		"--name",
		name,
		"--label",
		"fastt.phase2=" + runId,
		"--network",
		"none",
		"--read-only",
		"--memory",
		"768m",
		"--cpus",
		"2",
		"--tmpfs",
		"/var/lib/postgresql/data:rw,noexec,nosuid,size=512m",
		"--tmpfs",
		"/var/run/postgresql:rw",
		"--tmpfs",
		"/tmp:rw",
		"-e",
		"PGDATA=/var/lib/postgresql/data/pgdata",
		"-e",
		"POSTGRES_HOST_AUTH_METHOD=trust",
		"-e",
		"POSTGRES_USER=" + role,
		"-e",
		"POSTGRES_DB=" + database,
		"postgres:17-alpine"
	)
	ownsContainer = true
	const inspected = JSON.parse(docker("inspect", name))[0]
	assertSafeRestoreTarget({
		name,
		runId,
		label: inspected.Config.Labels["fastt.phase2"],
		networkMode: inspected.HostConfig.NetworkMode,
		publishedPorts: Object.keys(inspected.HostConfig.PortBindings ?? {}).length,
		database,
		startedByThisRun: ownsContainer,
	})
	report.targetNetworkIsolated = true
	const readyUntil = Date.now() + 30000
	while (true) {
		try {
			if (localSql("SELECT 1") !== "1") throw Error("Restore database not ready")
			break
		} catch {
			if (Date.now() > readyUntil) throw Error("Restore target did not become ready")
			await new Promise((resolveWait) => setTimeout(resolveWait, 500))
		}
	}
	stage = "target-roles"
	for (const entry of roles)
		if (entry.rolname !== role)
			localSql(
				`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=${"'" + entry.rolname.replaceAll("'", "''") + "'"}) THEN CREATE ROLE ${ident(entry.rolname)} NOLOGIN; END IF; END $$;`
			)
	stage = "target-extensions"
	localSql(
		'CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;'
	)
	const restore = spawn(
		"docker",
		[
			"exec",
			"-i",
			name,
			"pg_restore",
			"--exit-on-error",
			"--clean",
			"--if-exists",
			"--no-owner",
			"--no-acl",
			"-U",
			role,
			"-d",
			database,
		],
		{ stdio: ["pipe", "pipe", "pipe"] }
	)
	stage = "restore-encrypted-backup"
	restore.stdout.resume()
	let restoreError = ""
	restore.stderr.on("data", (data) => {
		restoreError += String(data).slice(0, 4000)
	})
	const restored = waitProcess(restore)
	const decipher = createDecipheriv(
		"aes-256-gcm",
		readFileSync(keyPath),
		Buffer.from(report.encryption.iv, "hex")
	)
	decipher.setAuthTag(Buffer.from(report.encryption.tag, "hex"))
	try {
		await Promise.all([
			pipeline(createReadStream(encryptedDump), decipher, restore.stdin),
			restored,
		])
	} catch {
		report.restoreFailureDiagnostic =
			restoreError
				.split("\n")
				.find((line) => line.includes("ERROR:"))
				?.replace(/"[^"]*"|'[^']*'/g, "[redacted]")
				.slice(0, 300) ?? "Utility exited without a PostgreSQL diagnostic"
		report.restoreFailureCategory = /does not exist/.test(restoreError)
			? "missing-managed-dependency"
			: "restore-command-failed"
		throw Error("Encrypted backup restoration failed")
	}
	report.restored = true
	report.restoreCommandSeconds = Number(((performance.now() - recoveryStart) / 1000).toFixed(2))
	report.restoredTables = []
	stage = "verify-restored-data"
	for (const table of tables) {
		const raw = localSql(
			"SET timezone='UTC'; SET datestyle='ISO, MDY'; " +
				restorationChecksumSql(table.schema, table.name, signatures)
		)
		const line = raw.split("\n").at(-1),
			[rows, checksum] = line.split("|")
		report.restoredTables.push({
			table: fingerprint("table", table.schema + "." + table.name),
			rows,
			checksum,
		})
	}
	report.dataIntegrity =
		JSON.stringify(report.sourceTables) === JSON.stringify(report.restoredTables)
	const restoredSignatures = JSON.parse(
		localSql(
			"SELECT coalesce(json_agg(t),'[]'::json) FROM (SELECT n.nspname AS schema, c.relname AS name, a.attname AS column, pg_catalog.format_type(a.atttypid,a.atttypmod) AS type FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','auth') AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY n.nspname,c.relname,a.attnum) t"
		)
	)
	report.schemaInventoryIntegrity =
		JSON.stringify(signatures) === JSON.stringify(restoredSignatures)
	report.recoveryToVerifiedDataSeconds = Number(
		((performance.now() - recoveryStart) / 1000).toFixed(2)
	)
	if (!report.dataIntegrity || !report.schemaInventoryIntegrity)
		throw Error("Restored data or column inventory differs")
	console.log("Encrypted backup restored; row checksums and column inventory match")
} catch (error) {
	report.failed = true
	report.failedStage = stage
	report.connectionFailureCategory = recoveryConnectionFailure(error)
	report.databaseErrorCode = /^[A-Z0-9]{5}$/.test(error.code ?? "") ? error.code : null
	report.databaseErrorRoutine = /^[a-zA-Z0-9_]+$/.test(error.routine ?? "") ? error.routine : null
	report.utilityFailureCategory = /extension .* is not available/.test(String(error.stderr ?? ""))
		? "extension-unavailable"
		: /already exists/.test(String(error.stderr ?? ""))
			? "object-already-exists"
			: /syntax error/.test(String(error.stderr ?? ""))
				? "syntax-error"
				: null
	report.failure =
		error.message.includes("Encrypted backup") || error.message.includes("Restored data")
			? error.message
			: "Read-only backup or isolated restore failed; raw details withheld"
	process.exitCode = 1
} finally {
	await sql.end({ timeout: 3 })
	if (existsSync(rawDump)) unlinkSync(rawDump)
	if (ownsContainer) {
		try {
			const info = JSON.parse(docker("inspect", name))[0]
			if (info.Config.Labels["fastt.phase2"] === runId) {
				docker("stop", name)
				report.disposableTargetRemoved = true
			}
		} catch {
			report.disposableTargetRemoved = false
		}
	}
	report.finishedAt = new Date().toISOString()
	report.evidenceScope =
		"scoped-public-auth-database-restore-not-full-marketplace-disaster-recovery"
	writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n", {
		flag: "wx",
		mode: 0o600,
	})
	console.log(
		JSON.stringify(
			{
				report: join("artifacts/beta-environments", "restore-" + runId, "report.json"),
				sourceReadOnly: report.sourceReadOnly,
				sourceWriteDenied: report.sourceWriteDenied,
				restored: report.restored,
				dataIntegrity: report.dataIntegrity,
				schemaInventoryIntegrity: report.schemaInventoryIntegrity,
				recoveryToVerifiedDataSeconds: report.recoveryToVerifiedDataSeconds ?? null,
				failed: report.failed ?? false,
			},
			null,
			2
		)
	)
}
