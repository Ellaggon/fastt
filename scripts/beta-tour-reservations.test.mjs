import test from "node:test"
import assert from "node:assert/strict"
import {
	reservationTestEnvironment,
	assessTourTestReport,
	assessIntegratedTourReport,
	integratedTourVerdict,
} from "./beta-tour-reservations.mjs"

const input = {
	dbUrl: "postgres://test:synthetic@127.0.0.1:55432/postgres",
	gateway: "http://127.0.0.1:55433",
	anonKey: "synthetic",
	prohibited: ["dbfp_operational_resource"],
}
test("reservation child receives test-only database variables and no external secrets", () => {
	const previous = process.env.BREVO_API_KEY
	process.env.BREVO_API_KEY = "must-not-be-inherited"
	try {
		const env = reservationTestEnvironment(input)
		assert.equal(env.FASTT_DATA_ENV, "test")
		assert.equal(env.FASTT_TEST_DATABASE_URL, input.dbUrl)
		for (const key of ["DATABASE_URL", "DIRECT_URL", "SUPABASE_DB_POOLER_URL", "BREVO_API_KEY"])
			assert.equal(env[key], undefined)
		assert.equal(env.FASTT_ENABLE_LIVE_MONEY_MOVEMENT, "false")
	} finally {
		if (previous === undefined) delete process.env.BREVO_API_KEY
		else process.env.BREVO_API_KEY = previous
	}
})
test("reservation child refuses remote targets, absent identities and prohibited database", () => {
	assert.throws(() =>
		reservationTestEnvironment({
			...input,
			dbUrl: input.dbUrl.replace("127.0.0.1", "remote.example"),
		})
	)
	assert.throws(() => reservationTestEnvironment({ ...input, prohibited: [] }))
	const target = reservationTestEnvironment(input).FASTT_TEST_DATABASE_FINGERPRINT
	assert.throws(() => reservationTestEnvironment({ ...input, prohibited: [target] }))
})

test("operations evidence requires every selected case and distinguishes intentional filtering", () => {
	const selected = [
		"step four: provider attendance",
		"step four: no-show replay",
		"step four: guest_cancelled",
		"step four: provider_cancelled",
		"quotes before cancellation",
		"authorizes trip/check-in matrix",
		"step four: guest cancellation previews",
		"step four: booking notifications persist retries",
	]
	const report = {
		success: true,
		testResults: [
			{
				assertionResults: selected
					.map((fullName) => ({ fullName, status: "passed" }))
					.concat([{ fullName: "step three: competing tour holds", status: "skipped" }]),
			},
		],
	}
	assert.equal(assessTourTestReport(report, 0, true).passed, true)
	assert.equal(assessTourTestReport(report, 1, true).passed, false)
	report.testResults[0].assertionResults[0].status = "skipped"
	assert.equal(assessTourTestReport(report, 0, true).passed, false)
	report.testResults[0].assertionResults.shift()
	assert.equal(assessTourTestReport(report, 0, true).passed, false)
})

test("finance evidence requires decision and persistence scenarios without borrowing other steps", () => {
	const names = [
		"step five: tour collection",
		"step five: tour finance rejects",
		"step five: tour commission binds",
		"step five: one percent persists",
		"step five: connected local commission workflow",
		...Array.from(
			{ length: 45 },
			(_, i) => `one percent tour commission F5-0${(i % 8) + 1} case ${i}`
		),
	]
	const report = {
		success: true,
		testResults: [{ assertionResults: names.map((fullName) => ({ fullName, status: "passed" })) }],
	}
	assert.equal(assessTourTestReport(report, 0, false, true).passed, true)
	assert.equal(assessTourTestReport(report, 0, false, false).passed, false)
	report.testResults[0].assertionResults[0].status = "skipped"
	assert.equal(assessTourTestReport(report, 0, false, true).passed, false)
})

test("refund evidence requires all decision groups and connected tour scenarios", () => {
	const names = [
		"step six: connected refund partial",
		"step six: connected refund total",
		"step six: dispute blocks upheld",
		"step six: dispute blocks dismissed",
		"step six: pending refund blocks",
		"step six: tour cancellation ledger",
		...Array.from(
			{ length: 21 },
			(_, i) => `step six commission adjustments F6-0${(i % 6) + 1} case ${i}`
		),
	]
	const report = {
		success: true,
		testResults: [{ assertionResults: names.map((fullName) => ({ fullName, status: "passed" })) }],
	}
	assert.equal(assessTourTestReport(report, 0, false, false, true).passed, true)
	assert.equal(assessTourTestReport(report, 0, false, true).passed, false)
	report.testResults[0].assertionResults[0].status = "skipped"
	assert.equal(assessTourTestReport(report, 0, false, false, true).passed, false)
})

test("integrated evidence requires each block, both journeys and no selected skips", () => {
	const names = [
		"competing tour holds",
		"expiry racing confirmation",
		...Array.from({ length: 7 }, (_, i) => `reservation ${i}`),
		"step four: booking notifications persist retries",
		...Array.from({ length: 5 }, (_, i) => `step four: operation ${i}`),
		"step five: connected local commission workflow",
		...Array.from({ length: 5 }, (_, i) => `step five: finance ${i}`),
		...Array.from({ length: 45 }, (_, i) => `one percent tour commission F5-0${(i % 8) + 1} ${i}`),
		"step six: connected refund",
		"step six: dispute blocks",
		...Array.from({ length: 4 }, (_, i) => `step six: refund ${i}`),
		...Array.from(
			{ length: 21 },
			(_, i) => `step six commission adjustments F6-0${(i % 6) + 1} ${i}`
		),
		"step seven: integrated performed service",
		"step seven: integrated cancelled booking",
	]
	const report = {
		success: true,
		testResults: [
			{
				assertionResults: names
					.map((fullName) => ({ fullName, status: "passed" }))
					.concat([{ fullName: "browser preparation:", status: "skipped" }]),
			},
		],
	}
	assert.equal(assessIntegratedTourReport(report, 0).passed, true)
	assert.equal(assessIntegratedTourReport(report, 1).passed, false)
	const rows = report.testResults[0].assertionResults
	rows[0].status = "skipped"
	assert.equal(assessIntegratedTourReport(report, 0).passed, false)
	rows[0].status = "passed"
	rows[1].fullName = "step four: replaced reservation"
	assert.equal(assessIntegratedTourReport(report, 0).passed, false)
})

test("integrated verdict cannot approve hosting, real money or incomplete cleanup", () => {
	const report = {
		result: "passed",
		syntheticOnly: true,
		operationalConnectionsLoaded: false,
		publishedPortsLoopbackOnly: true,
		resourcesRemoved: true,
		tourRehearsal: { stepTwoPassed: true },
		integratedTests: { passed: true, groups: {} },
		checks: Object.fromEntries(
			[
				"providerIdentityRestored",
				"providerAuthorizationRestored",
				"administratorIdentityRestored",
				"administratorAuthorizationRestored",
				"anonymousDenied",
				"invalidTokenDenied",
				"wrongPasswordDenied",
				"providerDeniedAdmin",
				"administratorDeniedProvider",
				"bothDeniedPayoutRelease",
				"legacyAllowlistDisabled",
			].map((key) => [key, true])
		),
	}
	assert.equal(integratedTourVerdict(report).localIntegrationPassed, true)
	assert.equal(integratedTourVerdict(report).hostedCertified, false)
	assert.equal(integratedTourVerdict(report).liveMoneyCertified, false)
	assert.equal(integratedTourVerdict(report).commercialOpeningApproved, false)
	report.resourcesRemoved = false
	assert.equal(integratedTourVerdict(report).localIntegrationPassed, false)
	report.resourcesRemoved = true
	report.checks.bothDeniedPayoutRelease = false
	assert.equal(integratedTourVerdict(report).localIntegrationPassed, false)
})
