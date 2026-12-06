import { readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { resolve, join } from "node:path"
import { parse } from "dotenv"
import { S3Client, HeadBucketCommand } from "@aws-sdk/client-s3"
import { resources } from "./beta-environment-audit.mjs"

const root = process.cwd(),
	env = parse(readFileSync(join(root, ".env")))
const output = resolve(root, process.argv[2] || "artifacts/beta-environments/resource-probes.json")
if (!output.startsWith(join(root, "artifacts") + "/"))
	throw Error("Report must remain in artifacts")
const report = {
	observedAt: new Date().toISOString(),
	profile: ".env",
	source: "direct-service-read-only-probes-not-proof-of-hosted-app-runtime",
	resources: resources(env),
	probes: {},
	writesPerformed: false,
}
async function probe(id, action) {
	const start = performance.now()
	try {
		report.probes[id] = {
			ok: await action(),
			seconds: Number(((performance.now() - start) / 1000).toFixed(3)),
		}
	} catch {
		report.probes[id] = {
			ok: false,
			reason: "service-read-failed-details-withheld",
			seconds: Number(((performance.now() - start) / 1000).toFixed(3)),
		}
	}
}
await probe("auth", async () => {
	if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return false
	const response = await fetch(new URL("/auth/v1/health", env.SUPABASE_URL), {
		redirect: "error",
		headers: { apikey: env.SUPABASE_ANON_KEY },
		signal: AbortSignal.timeout(15000),
	})
	return response.ok
})
for (const [id, prefix] of [
	["images", "R2"],
	["documents", "R2_DOCUMENTS"],
])
	await probe(id, async () => {
		if (
			!env[prefix + "_ACCOUNT_ID"] ||
			!env[prefix + "_BUCKET_NAME"] ||
			!env[prefix + "_ACCESS_KEY_ID"] ||
			!env[prefix + "_SECRET_ACCESS_KEY"]
		)
			return false
		const client = new S3Client({
			region: "auto",
			endpoint: `https://${env[prefix + "_ACCOUNT_ID"]}.r2.cloudflarestorage.com`,
			maxAttempts: 1,
			credentials: {
				accessKeyId: env[prefix + "_ACCESS_KEY_ID"],
				secretAccessKey: env[prefix + "_SECRET_ACCESS_KEY"],
			},
		})
		try {
			await client.send(new HeadBucketCommand({ Bucket: env[prefix + "_BUCKET_NAME"] }), {
				abortSignal: AbortSignal.timeout(15000),
			})
			return true
		} finally {
			client.destroy()
		}
	})
await probe("cache", async () => {
	if (!env.UPSTASH_REDIS_REST_URL || !env.UPSTASH_REDIS_REST_TOKEN) return false
	const response = await fetch(new URL("/ping", env.UPSTASH_REDIS_REST_URL), {
		redirect: "error",
		headers: { Authorization: `Bearer ${env.UPSTASH_REDIS_REST_TOKEN}` },
		signal: AbortSignal.timeout(15000),
	})
	if (!response.ok) return false
	return (await response.json()).result === "PONG"
})
mkdirSync(resolve(output, ".."), { recursive: true })
writeFileSync(output, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 })
console.log(JSON.stringify({ probes: report.probes, writesPerformed: false }, null, 2))
if (Object.values(report.probes).some((probeResult) => probeResult.ok !== true))
	process.exitCode = 1
