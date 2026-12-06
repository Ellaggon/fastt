import test from "node:test"
import assert from "node:assert/strict"
import { custodyKeyField, selectCustodyKeys } from "./beta-vault-custody.mjs"

test("custody excludes historical keys but refuses a missing current key", () => {
	assert.deepEqual(selectCustodyKeys(["old.key", "current.key"], new Set(["current.key"])), [
		"current.key",
	])
	assert.throws(() => selectCustodyKeys(["old.key"], new Set(["current.key"])), /no local key/)
})

test("vault key fields retain all bytes and are hidden", () => {
	const bytes = Buffer.from(Array.from({ length: 32 }, (_, i) => i))
	const field = custodyKeyField(bytes)
	assert.equal(field.type, 1)
	assert.deepEqual(Buffer.from(field.value, "base64"), bytes)
	assert.throws(() => custodyKeyField(Buffer.alloc(31)))
	assert.throws(() => custodyKeyField(Buffer.alloc(33)))
})
