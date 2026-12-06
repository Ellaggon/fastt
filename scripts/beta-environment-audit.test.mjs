import test from "node:test"
import assert from "node:assert/strict"
import {
	postgresResource,
	resources,
	assessProfiles,
	assertSafeRestoreTarget,
	restorationChecksumSql,
	recoveryConnectionFailure,
} from "./beta-environment-audit.mjs"

test("connection failures classify nested DNS and access errors without retaining secrets", () => {
	assert.equal(
		recoveryConnectionFailure({ code: "ENOTFOUND", hostname: "private" }),
		"dns-resolution-failed"
	)
	assert.equal(
		recoveryConnectionFailure(new AggregateError([{ code: "EPERM" }])),
		"execution-access-denied"
	)
	assert.equal(
		recoveryConnectionFailure({ cause: { code: "28P01" } }),
		"database-authentication-failed"
	)
	assert.equal(recoveryConnectionFailure({ message: "postgres://secret" }), null)
	const loop = {}
	loop.cause = loop
	assert.equal(recoveryConnectionFailure(loop), null)
})

test("restore checksum compares float bits without excluding remaining row values", () => {
	const query = restorationChecksumSql("public", "locations", [
		{ schema: "public", name: "locations", column: "lat", type: "real" },
		{ schema: "public", name: "locations", column: "lng", type: "double precision" },
		{ schema: "public", name: "other", column: "ignored", type: "real" },
	])
	assert.match(query, /to_jsonb\(t\)/)
	assert.match(query, /float4send\(t\."lat"\)/)
	assert.match(query, /float8send\(t\."lng"\)/)
	assert.equal(query.includes("ignored"), false)
	assert.match(restorationChecksumSql('pub"lic', 'ta"ble', []), /FROM "pub""lic"\."ta""ble"/)
})
test("direct, session pooler and transaction pooler identify the same Supabase project", () => {
	const direct = postgresResource(
		"postgresql://postgres:secret@db.projecta.supabase.co:5432/postgres"
	)
	const session = postgresResource(
		"postgresql://postgres.projecta:other@aws-0-region.pooler.supabase.com:5432/postgres"
	)
	const transaction = postgresResource(
		"postgresql://readonly.projecta:hidden@aws-0-region.pooler.supabase.com:6543/postgres"
	)
	assert.equal(direct.resource, session.resource)
	assert.equal(direct.resource, transaction.resource)
	assert.notEqual(
		direct.resource,
		postgresResource(
			"postgresql://postgres.projectb:x@aws-0-region.pooler.supabase.com:5432/postgres"
		).resource
	)
})
test("invalid configuration errors do not disclose their input", () => {
	for (const field of ["DATABASE_URL", "SUPABASE_URL", "UPSTASH_REDIS_REST_URL"]) {
		try {
			resources({ [field]: "private-token-not-a-url" })
			assert.fail("Invalid URL accepted")
		} catch (error) {
			assert.equal(String(error.stack).includes("private-token-not-a-url"), false)
			assert.match(error.message, /configuration value withheld/)
		}
	}
})
test("password and connection role changes do not manufacture database isolation", () => {
	assert.equal(
		postgresResource("postgres://one:secret@localhost:55440/test").resource,
		postgresResource("postgres://two:rotated@localhost:55440/test").resource
	)
	assert.notEqual(
		postgresResource("postgres://one:x@localhost:55440/test").resource,
		postgresResource("postgres://one:x@localhost:55441/test").resource
	)
})
test("reports contain fingerprints, never URLs, passwords or tokens", () => {
	const result = resources({
		DATABASE_URL: "postgres://operator:topsecret@db.projecta.supabase.co/postgres",
		SUPABASE_URL: "https://projecta.supabase.co",
		R2_ACCOUNT_ID: "private-account",
		R2_BUCKET_NAME: "private-bucket",
		UPSTASH_REDIS_REST_URL: "https://private.upstash.io",
		UPSTASH_REDIS_REST_TOKEN: "token-secret",
	})
	const text = JSON.stringify(result)
	for (const value of [
		"topsecret",
		"private-account",
		"private-bucket",
		"https://",
		"projecta.supabase.co",
		"token-secret",
	])
		assert.equal(text.includes(value), false)
	assert.equal(result.database.project, result.auth.project)
})
test("detects test DB sharing operational resource despite different URL shapes", () => {
	const a = {
		id: "operational",
		declaredDataEnvironment: "production",
		resources: resources({
			DATABASE_URL: "postgres://postgres:pw@db.projecta.supabase.co/postgres",
		}),
	}
	const b = {
		id: "test",
		declaredDataEnvironment: "test",
		resources: resources({
			FASTT_TEST_DATABASE_URL:
				"postgres://postgres.projecta:pw@aws-0-x.pooler.supabase.com:6543/postgres",
		}),
	}
	assert.ok(assessProfiles([a, b]).some((f) => f.code === "test-database-shared-with-runtime"))
})
test("detects shared buckets, Auth mismatch, and missing explicit environment", () => {
	const p = {
		id: "candidate",
		declaredDataEnvironment: null,
		resources: resources({
			DATABASE_URL: "postgres://postgres:pw@db.projecta.supabase.co/postgres",
			SUPABASE_URL: "https://projectb.supabase.co",
			R2_ACCOUNT_ID: "same",
			R2_BUCKET_NAME: "bucket",
			R2_DOCUMENTS_ACCOUNT_ID: "same",
			R2_DOCUMENTS_BUCKET_NAME: "bucket",
		}),
	}
	const codes = assessProfiles([p]).map((f) => f.code)
	for (const code of [
		"data-environment-not-explicit",
		"database-auth-project-mismatch",
		"image-document-bucket-shared",
	])
		assert.ok(codes.includes(code))
})
test("restore refuses existing, networked, exposed or incorrectly labelled targets", () => {
	const good = {
		name: "fastt-phase2-restore-owned",
		runId: "owned",
		label: "owned",
		networkMode: "none",
		publishedPorts: 0,
		database: "fastt_restore_owned",
		startedByThisRun: true,
	}
	assert.equal(assertSafeRestoreTarget(good), true)
	for (const change of [
		{ networkMode: "bridge" },
		{ publishedPorts: 1 },
		{ startedByThisRun: false },
		{ label: "another" },
		{ database: "postgres" },
		{ name: "existing-certification-db" },
	])
		assert.throws(() => assertSafeRestoreTarget({ ...good, ...change }), /Restore target/)
})
