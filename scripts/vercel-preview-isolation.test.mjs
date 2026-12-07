import test from "node:test"
import assert from "node:assert/strict"
import { assertVercelPreviewIsolation, PREVIEW_PROJECT } from "./vercel-preview-isolation.mjs"

function valid() {
	return {
		VERCEL_ENV: "preview",
		FASTT_DATA_ENV: "staging",
		SUPABASE_URL: `https://${PREVIEW_PROJECT}.supabase.co`,
		SUPABASE_ANON_KEY: "test-only",
		DATABASE_URL: `postgres://postgres.${PREVIEW_PROJECT}:synthetic@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`,
		DIRECT_URL: `postgres://postgres:synthetic@db.${PREVIEW_PROJECT}.supabase.co/postgres`,
		R2_BUCKET_NAME: "fastt-preview-images",
		R2_ACCOUNT_ID: "synthetic",
		R2_ACCESS_KEY_ID: "synthetic",
		R2_SECRET_ACCESS_KEY: "synthetic",
		R2_DOCUMENTS_BUCKET_NAME: "fastt-documents-staging",
		R2_DOCUMENTS_ACCOUNT_ID: "synthetic",
		R2_DOCUMENTS_ACCESS_KEY_ID: "synthetic",
		R2_DOCUMENTS_SECRET_ACCESS_KEY: "synthetic",
		EMAIL_PROVIDER: "log",
		FASTT_DOCUMENT_PIPELINE_ENABLED: "false",
	}
}
test("does not change production or local configuration", () => {
	for (const VERCEL_ENV of [undefined, "production", "development"])
		assert.doesNotThrow(() => assertVercelPreviewIsolation({ VERCEL_ENV }))
})
test("accepts the pinned isolated resource configuration", () => {
	assert.doesNotThrow(() => assertVercelPreviewIsolation(valid()))
})

test("permits scoped Brevo testing only with valid sender and one explicit recipient", () => {
	const env = {
		...valid(),
		EMAIL_PROVIDER: "brevo",
		BREVO_API_KEY: "synthetic",
		BREVO_SENDER_EMAIL: "sender@example.com",
		PREVIEW_EMAIL_ALLOWED_TO: "test@example.com",
	}
	assert.doesNotThrow(() => assertVercelPreviewIsolation(env))
	for (const key of ["BREVO_API_KEY", "BREVO_SENDER_EMAIL", "PREVIEW_EMAIL_ALLOWED_TO"])
		assert.throws(() => assertVercelPreviewIsolation({ ...env, [key]: "" }))
	assert.throws(() =>
		assertVercelPreviewIsolation({
			...env,
			PREVIEW_EMAIL_ALLOWED_TO: "one@example.com,two@example.com",
		})
	)
})
test("rejects every inherited alternate database, even when runtime is safe", () => {
	for (const key of ["DATABASE_URL", "SUPABASE_DB_POOLER_URL", "DIRECT_URL", "SUPABASE_DB_URL"])
		assert.throws(
			() =>
				assertVercelPreviewIsolation({
					...valid(),
					[key]: "postgres://postgres:do-not-print@db.xnbyxtqpediorzplfryh.supabase.co/postgres",
				}),
			(error) => !error.message.includes("do-not-print")
		)
})
test("rejects shared files, external cache, mail and document gateway", () => {
	for (const [key, content] of Object.entries({
		R2_BUCKET_NAME: "first-step",
		R2_DOCUMENTS_BUCKET_NAME: "fastt-documents-development",
		REDIS_URL: "rediss://synthetic",
		UPSTASH_REDIS_REST_URL: "https://synthetic",
		RESEND_API_KEY: "synthetic",
		DOCUMENT_ANALYSIS_GATEWAY_TOKEN: "synthetic",
		CHANNEX_API_KEY: "synthetic",
		FASTT_DOCUMENT_PIPELINE_ENABLED: "true",
		LOCAL_QA_AUTH_ENABLED: "true",
	}))
		assert.throws(() => assertVercelPreviewIsolation({ ...valid(), [key]: content }))
})
test("rejects missing and malformed connections without leaking values", () => {
	assert.throws(() => assertVercelPreviewIsolation({ VERCEL_ENV: "preview" }))
	assert.throws(
		() => assertVercelPreviewIsolation({ ...valid(), DIRECT_URL: "secret-invalid-value" }),
		(error) => !error.message.includes("secret-invalid-value")
	)
})
test("rejects a legacy JWT for another Auth project", () => {
	const payload = Buffer.from(JSON.stringify({ ref: "xnbyxtqpediorzplfryh" })).toString("base64url")
	assert.throws(() =>
		assertVercelPreviewIsolation({
			...valid(),
			SUPABASE_ANON_KEY: `eyJheader.${payload}.signature`,
		})
	)
})
