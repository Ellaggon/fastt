import test from "node:test"
import assert from "node:assert/strict"
import { assertPortalRecoveryTargets } from "./beta-portal-recovery.mjs"

const targets = {
	dbUrl: "postgres://fixture:synthetic@127.0.0.1:55000/postgres",
	gateway: "http://127.0.0.1:55001",
	storageEndpoint: "http://127.0.0.1:55002",
}
test("restored portal accepts only explicit loopback resources", () => {
	assert.doesNotThrow(() => assertPortalRecoveryTargets(targets))
	for (const [key, value] of [
		["dbUrl", "postgres://fixture:synthetic@remote.example:5432/postgres"],
		["gateway", "https://auth.example"],
		["storageEndpoint", "https://bucket.example"],
		["gateway", "http://127.0.0.1"],
	])
		assert.throws(() => assertPortalRecoveryTargets({ ...targets, [key]: value }), /loopback/)
})
