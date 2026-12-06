import test from "node:test"
import assert from "node:assert/strict"
import { dailyBackupWindow, shouldRunDailyBackup } from "./beta-daily-backup.mjs"

test("manual recovery is explicit, outside the schedule, and cannot duplicate a completed day", () => {
	const window = dailyBackupWindow(new Date("2026-12-06T15:00:00Z"))
	assert.equal(shouldRunDailyBackup("--run-if-due", window), false)
	assert.equal(shouldRunDailyBackup("--run-now", window), true)
	assert.equal(shouldRunDailyBackup("--check", window), false)
	assert.equal(shouldRunDailyBackup("--run-now", { ...window, alreadyCompleted: true }), false)
	assert.throws(() => shouldRunDailyBackup("--typo", window))
})

test("Bolivia nine remains thirteen UTC in both Chilean summer and winter", () => {
	for (const date of ["2026-12-05", "2027-06-05"]) {
		assert.equal(dailyBackupWindow(new Date(date + "T13:00:00Z")).due, true)
		assert.equal(dailyBackupWindow(new Date(date + "T12:00:00Z")).due, false)
		assert.equal(dailyBackupWindow(new Date(date + "T14:00:00Z")).due, false)
	}
})
test("scheduler jitter within the selected hour is allowed but a missed hour is not misreported", () => {
	assert.equal(dailyBackupWindow(new Date("2026-12-05T13:59:00Z")).due, true)
	assert.equal(dailyBackupWindow(new Date("2026-12-05T14:00:00Z")).due, false)
})
test("a successful local-day marker prevents duplicate daily uploads", () => {
	const now = new Date("2026-12-05T13:01:00Z")
	assert.equal(dailyBackupWindow(now, "2026-12-05").due, false)
	assert.equal(dailyBackupWindow(now, "2026-12-05").alreadyCompleted, true)
	assert.equal(dailyBackupWindow(now, "2026-12-04").due, true)
})
