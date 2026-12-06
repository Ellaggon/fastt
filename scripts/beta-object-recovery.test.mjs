import test from "node:test"
import assert from "node:assert/strict"
import { randomBytes, createHash } from "node:crypto"
import { mkdtempSync, rmSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
	sealArchive,
	openArchive,
	restoreArchive,
	isRecoveryBackupKey,
} from "./beta-object-recovery.mjs"

test("recovery copies are excluded to prevent recursive backup growth", () => {
	assert.equal(isRecoveryBackupKey("recovery-backups/v1/cycle/database.aes256gcm"), true)
	assert.equal(isRecoveryBackupKey("provider-documents/fixture/original"), false)
	assert.equal(isRecoveryBackupKey("products/recovery-backups/image.webp"), false)
})

test("authenticated archive rejects wrong keys and modified ciphertext", () => {
	const key = randomBytes(32),
		value = { version: 1, objects: [] },
		encrypted = sealArchive(value, key)
	assert.deepEqual(openArchive(encrypted, key), value)
	assert.throws(() => openArchive(encrypted, randomBytes(32)))
	encrypted[encrypted.length - 1] ^= 1
	assert.throws(() => openArchive(encrypted, key))
})
test("restore keeps original keys out of filesystem paths and verifies content", () => {
	const dir = mkdtempSync(join(tmpdir(), "fastt-object-unit-"))
	try {
		const bytes = Buffer.from("synthetic evidence"),
			object = {
				bucket: "fixture",
				key: "../../outside",
				size: bytes.length,
				sha256: createHash("sha256").update(bytes).digest("hex"),
				bytes: bytes.toString("base64"),
			}
		assert.equal(restoreArchive({ version: 1, objects: [object] }, dir).length, 1)
		assert.deepEqual(readdirSync(dir), ["0.object"])
		assert.throws(
			() => restoreArchive({ version: 1, objects: [{ ...object, sha256: "incorrect" }] }, dir),
			/integrity/
		)
		assert.throws(() => restoreArchive({ version: 0, objects: [] }, dir), /Invalid archive/)
	} finally {
		rmSync(dir, { recursive: true })
	}
})
