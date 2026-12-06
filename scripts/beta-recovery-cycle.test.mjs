import test from "node:test"
import assert from "node:assert/strict"
import { assessRecoveryReports } from "./beta-recovery-cycle.mjs"

const db = {
	restored: true,
	dataIntegrity: true,
	schemaInventoryIntegrity: true,
	sourceReadOnly: true,
	sourceWriteDenied: true,
	disposableTargetRemoved: true,
}
const objects = {
	restored: true,
	sourceWrites: false,
	temporaryTargetRemoved: true,
	buckets: [
		{ kind: "images", stableInventory: true, objects: 1, bytes: 10 },
		{ kind: "documents", stableInventory: true, objects: 1, bytes: 20 },
	],
	restoredObjects: [{}, {}],
}
test("successful data recovery never manufactures full phase or operational approval", () => {
	const r = assessRecoveryReports(db, objects)
	assert.equal(r.dataRecoveryScopePassed, true)
	for (const field of [
		"phaseTwoComplete",
		"backupScheduleVerified",
		"independentBackupCustodyVerified",
		"authServiceRestorationVerified",
		"hostedIsolationVerified",
		"referenceConsistencyVerified",
		"recoveryObjectivesAccepted",
	])
		assert.equal(r[field], false)
})
test("any missing source protection or integrity result prevents approval", () => {
	for (const field of Object.keys(db))
		assert.equal(
			assessRecoveryReports({ ...db, [field]: false }, objects).dataRecoveryScopePassed,
			false
		)
	assert.equal(assessRecoveryReports({ ...db, failed: true }, objects).databasePassed, false)
	assert.equal(assessRecoveryReports(null, null).dataRecoveryScopePassed, false)
})
test("object count, category, cleanup and stable inventory must all agree", () => {
	for (const bad of [
		{ ...objects, sourceWrites: true },
		{ ...objects, temporaryTargetRemoved: false },
		{ ...objects, restoredObjects: [] },
		{ ...objects, buckets: [objects.buckets[0], objects.buckets[0]] },
		{
			...objects,
			buckets: [{ ...objects.buckets[0], stableInventory: false }, objects.buckets[1]],
		},
	])
		assert.equal(assessRecoveryReports(db, bad).objectPassed, false)
})
