import test from "node:test"
import assert from "node:assert/strict"
import { tourRehearsalFixture, assertRehearsalEnvironment } from "./beta-tour-rehearsal.mjs"

const env = {
	SUPABASE_URL: "http://127.0.0.1:55001",
	SUPABASE_DB_POOLER_URL: "postgres://test:synthetic@127.0.0.1:55002/postgres",
	DIRECT_URL: "postgres://test:synthetic@127.0.0.1:55002/postgres",
	EMAIL_PROVIDER: "log",
	FASTT_DOCUMENT_PIPELINE_ENABLED: "false",
	FASTT_ENABLE_LIVE_MONEY_MOVEMENT: "false",
	LOCAL_QA_AUTH_ENABLED: "false",
	FASTT_INTERNAL_AUTH_ALLOWLIST_FALLBACK: "false",
}
test("rehearsal requires loopback services and safety flags", () => {
	assert.equal(assertRehearsalEnvironment(env), true)
	for (const key of ["SUPABASE_URL", "DIRECT_URL", "SUPABASE_DB_POOLER_URL"])
		assert.throws(() =>
			assertRehearsalEnvironment({ ...env, [key]: env[key].replace("127.0.0.1", "remote.example") })
		)
	for (const key of [
		"FASTT_DOCUMENT_PIPELINE_ENABLED",
		"FASTT_ENABLE_LIVE_MONEY_MOVEMENT",
		"LOCAL_QA_AUTH_ENABLED",
		"FASTT_INTERNAL_AUTH_ALLOWLIST_FALLBACK",
	])
		assert.throws(() => assertRehearsalEnvironment({ ...env, [key]: "true" }))
	assert.throws(() => assertRehearsalEnvironment({ ...env, EMAIL_PROVIDER: "brevo" }))
})
test("rehearsal refuses external credentials even when empty", () => {
	for (const key of [
		"R2_SECRET_ACCESS_KEY",
		"UPSTASH_REDIS_REST_TOKEN",
		"BREVO_API_KEY",
		"VERCEL",
		"FASTT_LIVE_MONEY_APPROVAL_REFERENCE",
	])
		assert.throws(() => assertRehearsalEnvironment({ ...env, [key]: "" }))
})
test("fixtures are unique, synthetic and not sellable", () => {
	const provider = "11111111-1111-4111-8111-111111111111"
	const a = tourRehearsalFixture(provider),
		b = tourRehearsalFixture(provider)
	assert.notEqual(a.ids.product, b.ids.product)
	assert.match(a.sql, /'fixture','draft'/)
	assert.match(a.sql, /'tour_slot','draft',false/)
	assert.match(a.sql, /'BOB'/)
	assert.doesNotMatch(
		a.sql,
		/INSERT INTO public\."(?:Booking|Hold|PaymentTransaction|ProviderDocument)"/
	)
	assert.throws(() => tourRehearsalFixture("'; DROP TABLE"))
})
