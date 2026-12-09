import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { homedir } from "node:os"
import { fileURLToPath } from "node:url"
import { dailyBackupWindow } from "./beta-daily-backup.mjs"

export const label = "com.fastt.daily-backup"
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const escapeXml = (value) =>
	String(value)
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&apos;")

export function launchAgentPlist(projectRoot, node, home) {
	const logs = join(projectRoot, "artifacts/beta-environments/daily")
	const path = [
		dirname(node),
		"/opt/homebrew/bin",
		"/usr/local/bin",
		"/Applications/Docker.app/Contents/Resources/bin",
		"/usr/bin",
		"/bin",
		"/usr/sbin",
		"/sbin",
	].join(":")
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${escapeXml(node)}</string><string>${escapeXml(join(projectRoot, "scripts/beta-backup-scheduler.mjs"))}</string><string>--tick</string></array>
<key>WorkingDirectory</key><string>${escapeXml(projectRoot)}</string>
<key>EnvironmentVariables</key><dict><key>HOME</key><string>${escapeXml(home)}</string><key>PATH</key><string>${escapeXml(path)}</string></dict>
<key>RunAtLoad</key><true/>
<key>StartInterval</key><integer>300</integer>
<key>ProcessType</key><string>Background</string>
<key>StandardOutPath</key><string>${escapeXml(join(logs, "scheduler.log"))}</string>
<key>StandardErrorPath</key><string>${escapeXml(join(logs, "scheduler-error.log"))}</string>
</dict></plist>
`
}

function main() {
	const mode = process.argv[2]
	if (mode === "--tick") {
		// launchd uses the device clock; the existing guard owns Bolivia time and deduplication.
		if (!dailyBackupWindow(new Date()).due) return
		execFileSync(process.execPath, [join(root, "scripts/beta-daily-backup.mjs"), "--run-if-due"], {
			cwd: root,
			stdio: "inherit",
		})
		return
	}
	if (mode !== "--install" || process.platform !== "darwin")
		throw Error("Use --install on macOS or --tick")
	const agents = join(homedir(), "Library/LaunchAgents")
	const plist = join(agents, label + ".plist")
	mkdirSync(agents, { recursive: true, mode: 0o700 })
	mkdirSync(join(root, "artifacts/beta-environments/daily"), { recursive: true, mode: 0o700 })
	writeFileSync(plist, launchAgentPlist(root, process.execPath, homedir()), { mode: 0o600 })
	execFileSync("/usr/bin/plutil", ["-lint", plist], { stdio: "inherit" })
	const domain = `gui/${process.getuid()}`
	try {
		execFileSync("/bin/launchctl", ["bootout", domain + "/" + label], { stdio: "ignore" })
	} catch {
		/* First install has no existing job. */
	}
	execFileSync("/bin/launchctl", ["bootstrap", domain, plist], { stdio: "inherit" })
	execFileSync("/bin/launchctl", ["print", domain + "/" + label], { stdio: "inherit" })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
