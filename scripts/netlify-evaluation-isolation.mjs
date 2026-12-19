import { postgresResource } from "./beta-environment-audit.mjs"
import { PREVIEW_PROJECT } from "./vercel-preview-isolation.mjs"

export function assertNetlifyEvaluationIsolation(env) {
	if (env.NETLIFY !== "true") return
	if (env.FASTT_DATA_ENV !== "staging" && env.FASTT_HOSTING_EVALUATION_READ_ONLY !== "true") return
	const failures = []
	const required = {
		FASTT_DATA_ENV: "staging",
		FASTT_HOSTING_EVALUATION_READ_ONLY: "true",
		SUPABASE_URL: `https://${PREVIEW_PROJECT}.supabase.co`,
		R2_BUCKET_NAME: "fastt-preview-images",
		EMAIL_PROVIDER: "log",
		FASTT_DOCUMENT_PIPELINE_ENABLED: "false",
		FASTT_BOOKING_NOTIFICATIONS_ENABLED: "false",
		FASTT_BOOKING_NOTIFICATION_SCHEDULER_ENABLED: "false",
	}
	for (const [key, value] of Object.entries(required)) if (env[key] !== value) failures.push(key)
	for (const key of [
		"SUPABASE_ANON_KEY",
		"SUPABASE_DB_POOLER_URL",
		"R2_ACCOUNT_ID",
		"R2_ACCESS_KEY_ID",
		"R2_SECRET_ACCESS_KEY",
	])
		if (!env[key]) failures.push(key)
	const expected = postgresResource(
		`postgres://postgres@db.${PREVIEW_PROJECT}.supabase.co/postgres`
	).resource
	for (const key of ["DATABASE_URL", "SUPABASE_DB_POOLER_URL", "DIRECT_URL", "SUPABASE_DB_URL"]) {
		if (!env[key]) continue
		try {
			if (postgresResource(env[key]).resource !== expected) failures.push(key)
		} catch {
			failures.push(key)
		}
	}
	if ((env.FASTT_HOSTING_EVALUATION_PASSWORD ?? "").length < 32)
		failures.push("FASTT_HOSTING_EVALUATION_PASSWORD")
	for (const key of [
		"BREVO_API_KEY",
		"RESEND_API_KEY",
		"CRON_SECRET",
		"UPSTASH_REDIS_REST_URL",
		"REDIS_URL",
		"DOCUMENT_ANALYSIS_GATEWAY_URL",
	])
		if (env[key]) failures.push(key)
	if (env.LOCAL_QA_AUTH_ENABLED === "true") failures.push("LOCAL_QA_AUTH_ENABLED")
	if (failures.length)
		throw Error(
			`Netlify evaluation isolation rejected: ${[...new Set(failures)].join(", ")}. Values withheld.`
		)
}
