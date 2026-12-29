import { describe, expect, it } from "vitest"
import {
	isWorkersEvaluationIsolated,
	isWorkersRehearsalIsolated,
	isWorkersRehearsalRoute,
} from "./workers-evaluation-isolation"

const evaluation = {
	FASTT_DATA_ENV: "staging",
	FASTT_HOSTING_EVALUATION_READ_ONLY: "true",
	SUPABASE_URL: "https://ftgpfxmwpaqrlltdzsei.supabase.co",
	SUPABASE_ANON_KEY: "test-key",
	EMAIL_PROVIDER: "log",
	FASTT_DOCUMENT_PIPELINE_ENABLED: "false",
	FASTT_BOOKING_NOTIFICATIONS_ENABLED: "false",
	FASTT_BOOKING_NOTIFICATION_SCHEDULER_ENABLED: "false",
	FASTT_HOSTING_EVALUATION_PASSWORD: "x".repeat(32),
}

describe("Workers evaluation isolation", () => {
	it("requires Hyperdrive as the only database connection", () => {
		expect(isWorkersEvaluationIsolated(evaluation, "binding")).toBe(true)
		expect(isWorkersEvaluationIsolated(evaluation)).toBe(false)
	})

	it.each([
		["DATABASE_URL", "other"],
		["SUPABASE_URL", "https://other.supabase.co"],
		["FASTT_BOOKING_NOTIFICATIONS_ENABLED", "true"],
		["FASTT_HOSTING_EVALUATION_PASSWORD", "short"],
		["R2_BUCKET_NAME", "first-step"],
		["LOCAL_QA_AUTH_ENABLED", "true"],
	])("rejects an unsafe %s setting", (key, value) => {
		expect(isWorkersEvaluationIsolated({ ...evaluation, [key]: value }, "binding")).toBe(false)
	})
})

describe("Workers rehearsal isolation", () => {
	const rehearsal = {
		...evaluation,
		FASTT_WORKERS_PROFILE: "rehearsal",
		FASTT_HOSTING_EVALUATION_READ_ONLY: "false",
		R2_BUCKET_NAME: "fastt-preview-images",
	}

	it("requires the rehearsal environment and the preview image bucket", () => {
		expect(isWorkersRehearsalIsolated(rehearsal, "binding")).toBe(true)
		expect(isWorkersRehearsalIsolated(evaluation, "binding")).toBe(false)
		expect(isWorkersRehearsalIsolated({ ...rehearsal, R2_BUCKET_NAME: "live" }, "binding")).toBe(
			false
		)
		expect(
			isWorkersRehearsalIsolated(
				{ ...rehearsal, FASTT_ENABLE_LIVE_MONEY_MOVEMENT: "true" },
				"binding"
			)
		).toBe(false)
	})

	it("permits only named rehearsal operations and keeps ordinary cron routes closed", () => {
		expect(isWorkersRehearsalRoute("GET", "/admin")).toBe(true)
		expect(isWorkersRehearsalRoute("POST", "/admin")).toBe(false)
		expect(isWorkersRehearsalRoute("POST", "/api/auth/mfa/verify")).toBe(true)
		expect(isWorkersRehearsalRoute("POST", "/api/booking/confirm")).toBe(true)
		expect(isWorkersRehearsalRoute("POST", "/api/uploads/complete")).toBe(true)
		expect(isWorkersRehearsalRoute("GET", "/api/uploads/complete")).toBe(false)
		expect(isWorkersRehearsalRoute("GET", "/api/cron/compliance-case-reconciliation")).toBe(false)
	})
})
