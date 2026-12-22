const previewUrl = "https://ftgpfxmwpaqrlltdzsei.supabase.co"

const required = {
	FASTT_DATA_ENV: "staging",
	FASTT_HOSTING_EVALUATION_READ_ONLY: "true",
	SUPABASE_URL: previewUrl,
	EMAIL_PROVIDER: "log",
	FASTT_DOCUMENT_PIPELINE_ENABLED: "false",
	FASTT_BOOKING_NOTIFICATIONS_ENABLED: "false",
	FASTT_BOOKING_NOTIFICATION_SCHEDULER_ENABLED: "false",
} as const

const forbidden =
	/^(?:(?:DATABASE_URL|DIRECT_URL|SUPABASE_DB_URL|SUPABASE_DB_POOLER_URL|SUPABASE_SERVICE_ROLE_KEY|CRON_SECRET)$|(?:BREVO|RESEND|REDIS|UPSTASH|STRIPE|CHANNEX|CLOUDBEDS|PERSONA|JUMIO|DOCUMENT_ANALYSIS_GATEWAY|R2_DOCUMENTS)_)/

export function isWorkersEvaluationIsolated(
	env: Record<string, string | undefined>,
	connectionString?: string
): boolean {
	return (
		Boolean(connectionString && env.SUPABASE_ANON_KEY) &&
		Object.entries(required).every(([name, value]) => env[name] === value) &&
		!Object.entries(env).some(([name, value]) => value && forbidden.test(name)) &&
		(!env.SUPABASE_JWKS_URL ||
			env.SUPABASE_JWKS_URL === `${previewUrl}/auth/v1/.well-known/jwks.json`) &&
		(!env.R2_BUCKET_NAME || env.R2_BUCKET_NAME === "fastt-preview-images") &&
		env.LOCAL_QA_AUTH_ENABLED !== "true" &&
		(env.FASTT_HOSTING_EVALUATION_PASSWORD?.length ?? 0) >= 32
	)
}
