import { execFile } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmdirSync, existsSync } from "node:fs"
import { resolve, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const execute = promisify(execFile)
export function assessRecoveryReports(database, objects) {
	const databasePassed =
		database?.failed !== true &&
		database?.restored === true &&
		database?.dataIntegrity === true &&
		database?.schemaInventoryIntegrity === true &&
		database?.sourceReadOnly === true &&
		database?.sourceWriteDenied === true &&
		database?.disposableTargetRemoved === true
	const buckets = objects?.buckets ?? []
	const objectPassed =
		objects?.restored === true &&
		objects?.sourceWrites === false &&
		objects?.temporaryTargetRemoved === true &&
		buckets.length === 2 &&
		new Set(buckets.map((b) => b.kind)).size === 2 &&
		buckets.every(
			(b) =>
				["images", "documents"].includes(b.kind) &&
				b.stableInventory === true &&
				Number.isInteger(b.objects) &&
				b.objects >= 0 &&
				Number.isInteger(b.bytes) &&
				b.bytes >= 0
		) &&
		Array.isArray(objects?.restoredObjects) &&
		objects.restoredObjects.length === buckets.reduce((n, b) => n + b.objects, 0)
	return {
		databasePassed,
		objectPassed,
		dataRecoveryScopePassed: databasePassed && objectPassed,
		scope: "database-content-and-object-byte-recovery-only",
		referenceConsistencyVerified: false,
		authServiceRestorationVerified: false,
		independentBackupCustodyVerified: false,
		backupScheduleVerified: false,
		hostedIsolationVerified: false,
		recoveryObjectivesAccepted: false,
		phaseTwoComplete: false,
	}
}
async function main() {
	if (process.argv[2] !== "--run")
		throw Error("Use --run for an explicit recovery cycle; this does not install a scheduler")
	const root = process.cwd(),
		base = resolve(root, "artifacts/beta-environments")
	mkdirSync(base, { recursive: true, mode: 0o700 })
	const lock = join(base, ".cycle-lock")
	try {
		mkdirSync(lock, { mode: 0o700 })
	} catch {
		throw Error(
			"Recovery cycle lock exists; inspect it instead of overriding a possibly active run"
		)
	}
	const id = randomUUID(),
		dir = join(base, "cycle-" + id)
	mkdirSync(dir, { mode: 0o700 })
	const report = {
		version: 1,
		startedAt: new Date().toISOString(),
		commands: [],
		schedulerInstalled: false,
		externalCopyPerformed: false,
		phaseTwoComplete: false,
	}
	let database, objects
	async function command(label, args) {
		const start = performance.now()
		try {
			const { stdout } = await execute(process.execPath, args, {
				cwd: root,
				env: { ...process.env, FASTT_DATA_ENV: "test" },
				maxBuffer: 1024 * 1024,
			})
			report.commands.push({
				label,
				passed: true,
				seconds: Number(((performance.now() - start) / 1000).toFixed(2)),
				outputSha256: createHash("sha256").update(stdout).digest("hex"),
			})
		} catch {
			report.commands.push({
				label,
				passed: false,
				seconds: Number(((performance.now() - start) / 1000).toFixed(2)),
			})
			throw Error("Recovery step failed; details withheld")
		}
	}
	async function capture(prefix, script) {
		const before = new Set(readdirSync(base))
		await command(prefix, ["scripts/" + script])
		const created = readdirSync(base).filter(
			(name) =>
				name.startsWith(prefix + "-") &&
				!before.has(name) &&
				existsSync(join(base, name, "report.json"))
		)
		if (created.length !== 1) throw Error("Recovery evidence cannot be attributed uniquely")
		const relative = join("artifacts/beta-environments", created[0], "report.json")
		return { path: relative, content: JSON.parse(readFileSync(join(root, relative))) }
	}
	try {
		await command("tool-tests", [
			"--test",
			"scripts/beta-environment-audit.test.mjs",
			"scripts/beta-object-recovery.test.mjs",
			"scripts/beta-recovery-cycle.test.mjs",
			"scripts/beta-backup-cloud-copy.test.mjs",
			"scripts/beta-daily-backup.test.mjs",
		])
		await command("simulated-cache-and-auth-tests", [
			"node_modules/vitest/vitest.mjs",
			"run",
			"tests/unit/beta-cache-recovery.test.ts",
			"tests/unit/beta-auth-recovery.test.ts",
			"--reporter=json",
			"--outputFile",
			join(dir, "simulated-tests.json"),
		])
		database = await capture("restore", "beta-restore-drill.mjs")
		objects = await capture("objects", "beta-object-recovery.mjs")
		report.evidence = { database: database.path, objects: objects.path }
		report.assessment = assessRecoveryReports(database.content, objects.content)
		if (!report.assessment.dataRecoveryScopePassed) throw Error("Recovery scope did not pass")
		report.scopedResult = "passed"
	} catch {
		report.scopedResult = "failed"
		process.exitCode = 1
	} finally {
		report.finishedAt = new Date().toISOString()
		writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n", {
			mode: 0o600,
			flag: "wx",
		})
		rmdirSync(lock)
		console.log(
			JSON.stringify(
				{
					report: join("artifacts/beta-environments", "cycle-" + id, "report.json"),
					result: report.scopedResult,
					phaseTwoComplete: false,
				},
				null,
				2
			)
		)
	}
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
