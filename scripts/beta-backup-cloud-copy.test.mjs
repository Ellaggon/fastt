import test from "node:test"
import assert from "node:assert/strict"
import { checkCloudBudget, recoveryManifest } from "./beta-backup-cloud-copy.mjs"

test("cloud copy refuses unknown, negative or over-budget inventories", () => {
	const valid = {
		currentBytes: 16000000,
		recoveryBytes: 0,
		uploadBytes: 24000000,
		bucketsReadable: true,
	}
	assert.equal(checkCloudBudget(valid), true)
	for (const change of [
		{ bucketsReadable: false },
		{ currentBytes: -1 },
		{ uploadBytes: 40 * 1024 * 1024 },
		{ currentBytes: 1000000000 },
		{ recoveryBytes: 512 * 1024 * 1024 },
	])
		assert.throws(() => checkCloudBudget({ ...valid, ...change }))
})
test("manifest includes only recovery metadata, never caller secrets or key bytes", () => {
	const db = {
		encryption: { algorithm: "aes-256-gcm", iv: "00".repeat(12), tag: "00".repeat(16) },
		encryptedBackupSha256: "cipher-hash",
		plaintextBackupSha256: "plain-hash",
		key: "do-not-upload",
		password: "private-password",
	}
	const manifest = recoveryManifest(
		db,
		{ encryptedBackupSha256: "objects-hash", key: "secret-key" },
		{ cycle: "fixture-cycle", database: "db-id", objects: "objects-id" }
	)
	assert.equal(manifest.keysIncluded, false)
	for (const value of ["do-not-upload", "private-password", "secret-key"])
		assert.equal(JSON.stringify(manifest).includes(value), false)
	assert.throws(() => recoveryManifest({ encryption: {} }, {}, {}), /encryption metadata/)
})
