import { test } from "node:test"
import assert from "node:assert/strict"
import { assertNetlifyEvaluationIsolation } from "./netlify-evaluation-isolation.mjs"
import { PREVIEW_PROJECT } from "./vercel-preview-isolation.mjs"

const isolated = {
	NETLIFY: "true",
	FASTT_DATA_ENV: "staging",
	FASTT_HOSTING_EVALUATION_READ_ONLY: "true",
	FASTT_POSTGRES_POOL_MAX: "1",
	FASTT_HOSTING_EVALUATION_PASSWORD: "test-only-password-with-at-least-32-characters",
	SUPABASE_URL: `https://${PREVIEW_PROJECT}.supabase.co`,
	SUPABASE_ANON_KEY: "synthetic",
	SUPABASE_DB_POOLER_URL: `postgres://postgres.${PREVIEW_PROJECT}:fake@example.pooler.supabase.com:6543/postgres`,
	R2_BUCKET_NAME: "fastt-preview-images",
	R2_ACCOUNT_ID: "synthetic",
	R2_ACCESS_KEY_ID: "synthetic",
	R2_SECRET_ACCESS_KEY: "synthetic",
	EMAIL_PROVIDER: "log",
	FASTT_DOCUMENT_PIPELINE_ENABLED: "false",
	FASTT_BOOKING_NOTIFICATIONS_ENABLED: "false",
	FASTT_BOOKING_NOTIFICATION_SCHEDULER_ENABLED: "false",
}
test("accepts isolated evaluation and credential-free local build", () => {
	assert.doesNotThrow(() => assertNetlifyEvaluationIsolation(isolated))
	assert.doesNotThrow(() => assertNetlifyEvaluationIsolation({ NETLIFY: "true" }))
})
test("rejects a hosted build when both evaluation flags are missing", () => {
	assert.throws(() => assertNetlifyEvaluationIsolation({ NETLIFY: "true", CONTEXT: "branch-deploy" }), /FASTT_DATA_ENV/)
})
test("rejects a configured adapter build without evaluation flags", () => {
	assert.throws(() => assertNetlifyEvaluationIsolation({ NETLIFY: "true", SUPABASE_URL: "https://wrong.supabase.co", DATABASE_URL: "postgres://synthetic@fake.invalid/db" }), /FASTT_DATA_ENV/)
})
for (const [key, value] of Object.entries({
	DATABASE_URL: "postgres://postgres:secret@db.wrong.supabase.co/postgres",
	SUPABASE_URL: "https://wrong.supabase.co",
	SUPABASE_JWKS_URL: "https://wrong.supabase.co/auth/v1/.well-known/jwks.json",
	SUPABASE_ANON_KEY: `eyJ.${Buffer.from(JSON.stringify({ ref: "wrong" })).toString("base64url")}.fake`,
	SUPABASE_SERVICE_ROLE_KEY: "unexpected",
	R2_BUCKET_NAME: "first-step",
	FASTT_DATA_ENV: "production",
	FASTT_HOSTING_EVALUATION_READ_ONLY: "false",
	FASTT_POSTGRES_POOL_MAX: "10",
	SUPABASE_DB_POOLER_URL: `postgres://postgres.${PREVIEW_PROJECT}:fake@pooler.pooler.supabase.com:5432/postgres`,
	FASTT_HOSTING_EVALUATION_PASSWORD: "",
	EMAIL_PROVIDER: "brevo",
	FASTT_BOOKING_NOTIFICATIONS_ENABLED: "true",
	CRON_SECRET: "secret",
	R2_DOCUMENTS_BUCKET_NAME: "unexpected",
})) {
	test(`rejects invalid ${key}`, () => {
		assert.throws(
			() => assertNetlifyEvaluationIsolation({ ...isolated, [key]: value }),
			(error) => {
				assert.match(error.message, new RegExp(key))
				assert.ok(!error.message.includes("postgres://"))
				return true
			}
		)
	})
}
