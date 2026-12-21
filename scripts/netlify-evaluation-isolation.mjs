import { postgresResource } from "./beta-environment-audit.mjs"
import { PREVIEW_PROJECT } from "./vercel-preview-isolation.mjs"

export function assertNetlifyEvaluationIsolation(env) {
	if (env.NETLIFY !== "true") return
	const hosted = Boolean(env.CONTEXT || env.DEPLOY_ID || env.SITE_ID || env.BRANCH)
	const configured = Object.entries(env).some(([key, value]) =>
		Boolean(value) && /^(?:DATABASE_URL$|DIRECT_URL$|SUPABASE_|PUBLIC_SUPABASE_|R2_|REDIS_|UPSTASH_|BREVO_|RESEND_|CRON_SECRET$|DOCUMENT_ANALYSIS_GATEWAY_|CHANNEX_|CLOUDBEDS_|STRIPE_|PERSONA_|JUMIO_)/.test(key)
	)
	// Only a credential-free local adapter build may omit the evaluation configuration.
	if (!hosted && !configured && env.FASTT_DATA_ENV !== "staging" && env.FASTT_HOSTING_EVALUATION_READ_ONLY !== "true") return
	const failures = []
	const required = {
		FASTT_DATA_ENV: "staging",
		FASTT_HOSTING_EVALUATION_READ_ONLY: "true",
		FASTT_POSTGRES_POOL_MAX: "1",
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
	try {
		const pooler = new URL(env.SUPABASE_DB_POOLER_URL ?? "")
		if (!pooler.hostname.endsWith(".pooler.supabase.com") || pooler.port !== "6543")
			failures.push("SUPABASE_DB_POOLER_URL transaction mode")
	} catch {
		failures.push("SUPABASE_DB_POOLER_URL transaction mode")
	}
	if (
		env.SUPABASE_JWKS_URL &&
		env.SUPABASE_JWKS_URL !== `${required.SUPABASE_URL}/auth/v1/.well-known/jwks.json`
	)
		failures.push("SUPABASE_JWKS_URL")
	if (env.SUPABASE_ANON_KEY?.startsWith("eyJ")) {
		try {
			const claims = JSON.parse(
				Buffer.from(env.SUPABASE_ANON_KEY.split(".")[1], "base64url").toString()
			)
			if (claims.ref !== PREVIEW_PROJECT) failures.push("SUPABASE_ANON_KEY")
		} catch {
			failures.push("SUPABASE_ANON_KEY")
		}
	}
	if ((env.FASTT_HOSTING_EVALUATION_PASSWORD ?? "").length < 32)
		failures.push("FASTT_HOSTING_EVALUATION_PASSWORD")
	for (const key of [
		"BREVO_API_KEY",
		"RESEND_API_KEY",
		"CRON_SECRET",
		"UPSTASH_REDIS_REST_URL",
		"UPSTASH_REDIS_REST_TOKEN",
		"REDIS_URL",
		"REDIS_TOKEN",
		"DOCUMENT_ANALYSIS_GATEWAY_URL",
		"DOCUMENT_ANALYSIS_GATEWAY_TOKEN",
		"SUPABASE_SERVICE_ROLE_KEY",
	])
		if (env[key]) failures.push(key)
	for (const [key, content] of Object.entries(env))
		if (content && /^(CHANNEX|CLOUDBEDS|STRIPE|PERSONA|JUMIO|R2_DOCUMENTS)_/.test(key))
			failures.push(key)
	if (env.LOCAL_QA_AUTH_ENABLED === "true") failures.push("LOCAL_QA_AUTH_ENABLED")
	if (failures.length)
		throw Error(
			`Netlify evaluation isolation rejected: ${[...new Set(failures)].join(", ")}. Values withheld.`
		)
}
