import { postgresResource } from "./beta-environment-audit.mjs"
import { z } from "zod"

// Public resource identities, not credentials. Update only after verifying a new target.
export const PREVIEW_PROJECT = "ftgpfxmwpaqrlltdzsei"
const productionProject = "xnbyxtqpediorzplfryh"
const databaseKeys = ["DATABASE_URL", "SUPABASE_DB_POOLER_URL", "DIRECT_URL", "SUPABASE_DB_URL"]

export function assertVercelPreviewIsolation(env) {
	if (env.VERCEL_ENV !== "preview") return
	const violations = []
	const value = (key) => String(env[key] ?? "").trim()
	const projectUrl = `https://${PREVIEW_PROJECT}.supabase.co`
	if (value("FASTT_DATA_ENV") !== "staging") violations.push("FASTT_DATA_ENV")
	if (value("SUPABASE_URL") !== projectUrl) violations.push("SUPABASE_URL")
	if (!value("SUPABASE_ANON_KEY")) violations.push("SUPABASE_ANON_KEY")
	if (!value("DATABASE_URL") && !value("SUPABASE_DB_POOLER_URL"))
		violations.push("runtime database missing")
	const expected = postgresResource(
		`postgres://postgres@db.${PREVIEW_PROJECT}.supabase.co/postgres`
	)
	for (const key of databaseKeys) {
		if (!value(key)) continue
		try {
			if (postgresResource(value(key)).resource !== expected.resource) violations.push(key)
		} catch {
			violations.push(key)
		}
	}
	if (
		value("SUPABASE_JWKS_URL") &&
		value("SUPABASE_JWKS_URL") !== `${projectUrl}/auth/v1/.well-known/jwks.json`
	)
		violations.push("SUPABASE_JWKS_URL")
	for (const key of ["SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"]) {
		const token = value(key)
		if (!token || !token.startsWith("eyJ")) continue
		try {
			const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString())
			if (claims.ref !== PREVIEW_PROJECT) violations.push(key)
		} catch {
			violations.push(key)
		}
	}
	if (value("R2_BUCKET_NAME") !== "fastt-preview-images") violations.push("R2_BUCKET_NAME")
	if (value("R2_DOCUMENTS_BUCKET_NAME") !== "fastt-documents-staging")
		violations.push("R2_DOCUMENTS_BUCKET_NAME")
	for (const prefix of ["R2", "R2_DOCUMENTS"]) {
		for (const suffix of ["ACCOUNT_ID", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY"])
			if (!value(`${prefix}_${suffix}`)) violations.push(`${prefix}_${suffix}`)
	}
	// Initially use local cache and no outbound integrations; neither certifies distributed operation.
	for (const key of [
		"UPSTASH_REDIS_REST_URL",
		"UPSTASH_REDIS_REST_TOKEN",
		"REDIS_URL",
		"REDIS_TOKEN",
		"RESEND_API_KEY",
		"CRON_SECRET",
		"DOCUMENT_ANALYSIS_GATEWAY_URL",
		"DOCUMENT_ANALYSIS_GATEWAY_TOKEN",
	])
		if (value(key)) violations.push(key)
	if (value("EMAIL_PROVIDER") === "brevo") {
		if (!value("BREVO_API_KEY")) violations.push("BREVO_API_KEY")
		for (const key of ["BREVO_SENDER_EMAIL", "PREVIEW_EMAIL_ALLOWED_TO"])
			if (!z.email().safeParse(value(key)).success) violations.push(key)
	} else if (value("EMAIL_PROVIDER") !== "log") violations.push("EMAIL_PROVIDER")
	if (value("FASTT_DOCUMENT_PIPELINE_ENABLED") !== "false")
		violations.push("FASTT_DOCUMENT_PIPELINE_ENABLED")
	if (value("LOCAL_QA_AUTH_ENABLED") === "true") violations.push("LOCAL_QA_AUTH_ENABLED")
	for (const [key, content] of Object.entries(env)) {
		if (!content) continue
		if (/^(CHANNEX|CLOUDBEDS|STRIPE|PERSONA|JUMIO)_/.test(key)) violations.push(key)
		if (/^SUPABASE_.*URL$/.test(key) && String(content).includes(productionProject))
			violations.push(key)
	}
	if (violations.length)
		throw Error(
			`Preview isolation configuration rejected: ${[...new Set(violations)].join(", ")}. Values withheld.`
		)
}
