import { afterEach, expect, test, vi } from "vitest"
import { POST } from "@/pages/api/internal/beta-email-probe"
import { sendTransactionalEmail } from "@/lib/email/sendTransactionalEmail"

vi.mock("@/lib/email/sendTransactionalEmail", () => ({ sendTransactionalEmail: vi.fn() }))
const token = "synthetic-probe-token-not-a-real-secret"
function configure() {
	vi.stubEnv("VERCEL_ENV", "production")
	vi.stubEnv("EMAIL_DELIVERY_MODE", "restricted")
	vi.stubEnv("BETA_EMAIL_PROBE_TOKEN", token)
	vi.stubEnv("BETA_EMAIL_PROBE_EXPIRES_AT", new Date(Date.now() + 60_000).toISOString())
	vi.stubEnv("EMAIL_PROVIDER", "brevo")
	vi.stubEnv("EMAIL_ALLOWED_TO", "test@example.com")
	vi.mocked(sendTransactionalEmail).mockResolvedValue({
		ok: true,
		provider: "brevo",
		id: "synthetic",
	})
}
function invoke(headers: Record<string, string> = { authorization: `Bearer ${token}` }) {
	return POST({
		request: new Request("https://beta.example/api/internal/beta-email-probe", {
			method: "POST",
			headers,
		}),
	} as Parameters<typeof POST>[0]) as Promise<Response>
}
afterEach(() => {
	vi.unstubAllEnvs()
	vi.clearAllMocks()
})
test.each(["preview", "development", ""])("probe is unavailable in %s", async (environment) => {
	configure()
	vi.stubEnv("VERCEL_ENV", environment)
	expect((await invoke()).status).toBe(404)
	expect(sendTransactionalEmail).not.toHaveBeenCalled()
})
test.each([
	"",
	"invalid",
	new Date(0).toISOString(),
	new Date(Date.now() + 48 * 3600_000).toISOString(),
])("invalid or excessive expiry fails closed", async (expiry) => {
	configure()
	vi.stubEnv("BETA_EMAIL_PROBE_EXPIRES_AT", expiry)
	expect((await invoke()).status).toBe(404)
	expect(sendTransactionalEmail).not.toHaveBeenCalled()
})
test("invalid credentials and cross-site requests cannot send", async () => {
	configure()
	expect((await invoke({})).status).toBe(401)
	expect(
		(await invoke({ authorization: `Bearer ${token}`, origin: "https://other.example" })).status
	).toBe(403)
	expect(sendTransactionalEmail).not.toHaveBeenCalled()
})
test("probe cannot send with unrestricted delivery", async () => {
	configure()
	vi.stubEnv("EMAIL_DELIVERY_MODE", "")
	expect((await invoke()).status).toBe(404)
	expect(sendTransactionalEmail).not.toHaveBeenCalled()
})
test("probe uses only server-owned recipient and content; acceptance is not receipt", async () => {
	configure()
	const response = await invoke()
	expect(response.status).toBe(200)
	expect(response.headers.get("cache-control")).toBe("no-store")
	expect(await response.json()).toMatchObject({ ok: true, deliveryConfirmed: false })
	expect(sendTransactionalEmail).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ to: "test@example.com", tags: { kind: "beta_runtime_probe" } })
	)
})
test("provider failures remain failures without retries", async () => {
	configure()
	vi.mocked(sendTransactionalEmail).mockResolvedValue({
		ok: false,
		provider: "brevo",
		error: "brevo_http_429",
	})
	expect((await invoke()).status).toBe(502)
	expect(sendTransactionalEmail).toHaveBeenCalledTimes(1)
})
