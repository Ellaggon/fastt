import test from "node:test"
import assert from "node:assert/strict"
import { launchAgentPlist, label } from "./beta-backup-scheduler.mjs"

test("native scheduler uses absolute paths, private logs and no Codex dependency", () => {
	const xml = launchAgentPlist("/project/fastt", "/runtime/bin/node", "/home/person")
	assert.ok(xml.includes(label))
	assert.ok(xml.includes("/project/fastt/scripts/beta-backup-scheduler.mjs"))
	assert.ok(xml.includes("<integer>300</integer>"))
	assert.ok(xml.includes("<string>--tick</string>"))
	assert.ok(xml.includes("scheduler-error.log"))
	assert.ok(!/codex|--run-now|KeepAlive|StartCalendarInterval/i.test(xml))
})

test("paths with XML punctuation are escaped without carrying credentials", () => {
	const xml = launchAgentPlist("/project/A&B<test>", "/runtime/node", "/home/O'Neil")
	assert.ok(xml.includes("A&amp;B&lt;test&gt;"))
	assert.ok(xml.includes("O&apos;Neil"))
	assert.ok(!/DATABASE_URL|SECRET|TOKEN/.test(xml))
})
