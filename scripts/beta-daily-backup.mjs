import { execFile } from "node:child_process"
import { readFileSync, writeFileSync, mkdirSync, rmdirSync, existsSync } from "node:fs"
import { resolve, join } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { randomUUID } from "node:crypto"

const execute = promisify(execFile)
export function shouldRunDailyBackup(mode, window) {
	if (!["--check", "--run-if-due", "--run-now"].includes(mode))
		throw Error("Invalid daily backup mode")
	return mode !== "--check" && !window.alreadyCompleted && (mode === "--run-now" || window.due)
}
export function dailyBackupWindow(now, completedDate = null) {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-GB", {
			timeZone: "America/La_Paz",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			hourCycle: "h23",
		})
			.formatToParts(now)
			.map((p) => [p.type, p.value])
	)
	const date = `${parts.year}-${parts.month}-${parts.day}`
	return {
		date,
		hour: Number(parts.hour),
		due: Number(parts.hour) === 9 && completedDate !== date,
		alreadyCompleted: completedDate === date,
		timeZone: "America/La_Paz",
	}
}
async function main() {
	const mode = process.argv[2]
	const root = process.cwd(),
		base = resolve(root, "artifacts/beta-environments/daily")
	mkdirSync(base, { recursive: true, mode: 0o700 })
	let window = dailyBackupWindow(new Date())
	const state = join(base, window.date + ".json")
	if (existsSync(state)) {
		const previous = JSON.parse(readFileSync(state))
		if (previous.verified === true) window = dailyBackupWindow(new Date(), previous.date)
	}
	if (!shouldRunDailyBackup(mode, window)) {
		console.log(JSON.stringify({ ...window, executionStarted: false }))
		return
	}
	const lock = join(base, ".daily-lock")
	const attempt = {
		version: 1,
		date: window.date,
		startedAt: new Date().toISOString(),
		trigger: mode === "--run-now" ? "manual-recovery" : "scheduled-window",
		verified: false,
		stage: "recovery-cycle",
	}
	const attemptPath = join(base, `attempt-${window.date}-${randomUUID()}.json`)
	try {
		mkdirSync(lock, { mode: 0o700 })
	} catch {
		throw Error("Daily backup already locked; do not override")
	}
	try {
		const options = { cwd: root, env: process.env, maxBuffer: 1024 * 1024 }
		const cycle = JSON.parse(
			(await execute(process.execPath, ["scripts/beta-recovery-cycle.mjs", "--run"], options))
				.stdout
		)
		if (cycle.result !== "passed") throw Error("New cycle failed")
		attempt.cycle = cycle.report
		attempt.stage = "external-copy"
		const cloud = JSON.parse(
			(
				await execute(
					process.execPath,
					["scripts/beta-backup-cloud-copy.mjs", "--upload", cycle.report],
					options
				)
			).stdout
		)
		if (cloud.verified !== true) throw Error("New cloud copy not verified")
		attempt.cloud = cloud.report
		attempt.verified = true
		const record = {
			version: 1,
			date: window.date,
			timeZone: window.timeZone,
			verified: true,
			finishedAt: new Date().toISOString(),
			cycle: cycle.report,
			cloud: cloud.report,
			keysUploaded: false,
			phaseTwoComplete: false,
			trigger: attempt.trigger,
		}
		writeFileSync(state, JSON.stringify(record, null, 2) + "\n", { mode: 0o600, flag: "wx" })
		console.log(JSON.stringify({ date: window.date, verified: true, phaseTwoComplete: false }))
	} catch (error) {
		attempt.verified = false
		attempt.failed = true
		// Child stdout is a sanitized report reference, never copy stderr or credentials.
		try {
			const child = JSON.parse(error.stdout ?? "{}")
			if (
				typeof child.report === "string" &&
				/^artifacts\/beta-environments\/[a-z0-9-]+\/report\.json$/.test(child.report)
			)
				attempt.failedReport = child.report
		} catch {
			/* Keep the failure even when the child emitted no report. */
		}
		console.error(
			"Daily backup failed; inspect the new recovery/cloud reports without exposing secrets"
		)
		process.exitCode = 1
	} finally {
		attempt.finishedAt = new Date().toISOString()
		writeFileSync(attemptPath, JSON.stringify(attempt, null, 2) + "\n", { mode: 0o600, flag: "wx" })
		rmdirSync(lock)
	}
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
