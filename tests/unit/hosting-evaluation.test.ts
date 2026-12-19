import { afterEach, expect, test, vi } from "vitest"
import {
	hostingEvaluationAccessResponse,
	hostingEvaluationResponse,
} from "@/lib/platform/hosting-evaluation"
afterEach(() => vi.unstubAllEnvs())
test("private evaluation fails closed without a configured password", () => {
	vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "true")
	vi.stubEnv("FASTT_DATA_ENV", "staging")
	vi.stubEnv("FASTT_HOSTING_EVALUATION_PASSWORD", "")
	expect(hostingEvaluationAccessResponse(new Request("https://test.invalid/"))?.status).toBe(503)
})
test("private evaluation challenges visitors and permits only the configured credential", () => {
	vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "true")
	vi.stubEnv("FASTT_DATA_ENV", "staging")
	const password = "test-only-password-with-at-least-32-characters"
	vi.stubEnv("FASTT_HOSTING_EVALUATION_PASSWORD", password)
	const request = (authorization?: string) =>
		new Request("https://test.invalid/dashboard", {
			headers: authorization ? { authorization } : {},
		})
	const denied = hostingEvaluationAccessResponse(request())
	expect(denied?.status).toBe(401)
	expect(denied?.headers.get("cache-control")).toBe("private, no-store")
	expect(denied?.headers.get("www-authenticate")).toContain("Basic")
	expect(hostingEvaluationAccessResponse(request("Basic invalid"))?.status).toBe(401)
	expect(
		hostingEvaluationAccessResponse(
			request(`Basic ${Buffer.from(`fastt-evaluation:${password}`).toString("base64")}`)
		)
	).toBeNull()
})
test("does not challenge production or non-evaluation traffic", () => {
	vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "true")
	vi.stubEnv("FASTT_DATA_ENV", "production")
	expect(hostingEvaluationAccessResponse(new Request("https://test.invalid/"))).toBeNull()
	vi.stubEnv("FASTT_DATA_ENV", "staging")
	vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "false")
	expect(hostingEvaluationAccessResponse(new Request("https://test.invalid/"))).toBeNull()
})
test.each(["POST", "PUT", "PATCH", "DELETE"])(
	"blocks %s mutations before handlers run",
	(method) => {
		vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "true")
		expect(
			hostingEvaluationResponse(new Request("https://test.invalid/api/inventory/hold", { method }))
				?.status
		).toBe(403)
	}
)
test.each(["/api/auth/signin", "/api/auth/logout"])(
	"permits existing session action %s",
	(path) => {
		vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "true")
		expect(
			hostingEvaluationResponse(new Request(`https://test.invalid${path}`, { method: "POST" }))
		).toBeNull()
	}
)
test("permits navigation but blocks GET cron execution", () => {
	vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "true")
	expect(hostingEvaluationResponse(new Request("https://test.invalid/dashboard"))).toBeNull()
	expect(
		hostingEvaluationResponse(new Request("https://test.invalid/api/cron/document-processing"))
			?.status
	).toBe(403)
})
test("does not alter the existing app when evaluation mode is absent", () => {
	vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", undefined)
	expect(
		hostingEvaluationResponse(
			new Request("https://test.invalid/api/inventory/hold", { method: "POST" })
		)
	).toBeNull()
})
