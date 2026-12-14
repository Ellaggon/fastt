import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { homedir } from "node:os"
import { resources, assessProfiles, fingerprint } from "./beta-environment-audit.mjs"

const root = process.cwd()
const destination = resolve(
	root,
	process.argv[2] || "artifacts/beta-environments/vercel-readonly.json"
)
if (!destination.startsWith(join(root, "artifacts") + "/"))
	throw Error("Report must remain in artifacts")
const linked = JSON.parse(readFileSync(join(root, ".vercel/project.json")))
if (linked.projectName !== "fastt")
	throw Error("Linked project is not the Fastt project observed in Brave")
const auth = JSON.parse(
	readFileSync(join(homedir(), "Library/Application Support/com.vercel.cli/auth.json"))
)
if (!auth.token) throw Error("Existing Vercel authentication unavailable")
async function get(path, query = {}) {
	const url = new URL(path, "https://api.vercel.com")
	// Use the scope observed in Brave; the local link can retain an obsolete personal owner.
	url.searchParams.set("slug", "ellaggons-projects")
	for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
	const response = await fetch(url, {
		method: "GET",
		redirect: "error",
		headers: { Authorization: `Bearer ${auth.token}` },
		signal: AbortSignal.timeout(30000),
	})
	if (!response.ok) throw Error(`Vercel read failed: HTTP ${response.status}`)
	return response.json()
}
try {
	const project = await get("/v9/projects/fastt")
	if (project.name !== "fastt") throw Error("Unexpected project")
	const envs = await get(`/v10/projects/${encodeURIComponent(project.id)}/env`, { decrypt: "true" })
	const profiles = ["production", "preview", "development"].map((target) => {
		const selected = (envs.envs ?? []).filter(
			(e) =>
				(Array.isArray(e.target) ? e.target : [e.target]).includes(target) &&
				!e.gitBranch &&
				typeof e.value === "string" && e.value.length > 0
		)
		const values = Object.fromEntries(selected.map((e) => [e.key, e.value]))
		return {
			id: `vercel-current-settings-${target}`,
			declaredDataEnvironment: values.FASTT_DATA_ENV || null,
			resources: resources(values),
			evidenceLevel: "project-settings-not-proof-of-existing-deployment-runtime",
			settingsCount: selected.length,
			unknownSensitiveValues: (envs.envs ?? []).filter(
				(e) =>
					(e.target ?? []).includes(target) && e.type === "sensitive" &&
					(typeof e.value !== "string" || e.value.length === 0)
			).length,
			flags: {
				hostingReadOnly: values.FASTT_HOSTING_EVALUATION_READ_ONLY === "true",
				documentPipeline: values.FASTT_DOCUMENT_PIPELINE_ENABLED === "true",
				localQaAuth: values.LOCAL_QA_AUTH_ENABLED === "true",
			},
		}
	})
	let teamPlan = null
	try {
		teamPlan =
			(await get(`/v2/teams/${encodeURIComponent(project.accountId)}`)).billing?.plan ?? null
	} catch {}
	const production = project.targets?.production ?? null
	const report = {
		version: 1,
		observedAt: new Date().toISOString(),
		project: project.name,
		projectIdentity: fingerprint("vercel", project.id),
		localLinkMatchesObservedProject: linked.projectId === project.id,
		teamPlan,
		configuredNode: project.nodeVersion ?? null,
		production: production
			? {
					deploymentIdentity: fingerprint("deployment", production.id),
					state: production.readyState ?? null,
					createdAt: production.createdAt ?? null,
					commit: production.meta?.githubCommitSha ?? null,
					branch: production.meta?.githubCommitRef ?? null,
					domains: (production.alias ?? []).filter(
						(a) => typeof a === "string" && !a.includes("git-")
					),
					runtimeDestinationsVerified: false,
				}
			: null,
		profiles,
		findings: assessProfiles(profiles),
		writesPerformed: false,
		secretsIncluded: false,
	}
	mkdirSync(resolve(destination, ".."), { recursive: true })
	writeFileSync(destination, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 })
	console.log(JSON.stringify(report, null, 2))
} catch (error) {
	const status = /^Vercel read failed: HTTP (\d{3})$/.exec(error.message)?.[1]
	mkdirSync(resolve(destination, ".."), { recursive: true })
	writeFileSync(
		destination,
		JSON.stringify(
			{
				version: 1,
				observedAt: new Date().toISOString(),
				project: linked.projectName,
				status: "unverified",
				httpStatus: status ? Number(status) : null,
				runtimeDestinationsVerified: false,
				writesPerformed: false,
				secretsIncluded: false,
			},
			null,
			2
		) + "\n",
		{ flag: "wx", mode: 0o600 }
	)
	console.error(
		error.message.startsWith("Vercel read failed")
			? error.message
			: "Vercel read-only audit failed; no secrets printed"
	)
	process.exitCode = 1
}
