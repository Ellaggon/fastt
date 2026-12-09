import { afterEach, expect, test, vi } from "vitest"
import { GET } from "@/pages/api/cron/pricing-bulk-jobs"
import { verifyCronAuthorization } from "@/lib/provider-external-calendar-scheduler"
import { runPricingBulkJobWorker } from "@/lib/pricing/pricing-bulk-job-worker"

vi.mock("@/lib/provider-external-calendar-scheduler", () => ({ verifyCronAuthorization: vi.fn() }))
vi.mock("@/lib/pricing/pricing-bulk-job-worker", () => ({ runPricingBulkJobWorker: vi.fn() }))
afterEach(() => {
	vi.unstubAllEnvs()
	vi.clearAllMocks()
})
const invoke = () =>
	GET({
		request: new Request("https://preview.example/api/cron/pricing-bulk-jobs", {
			headers: { authorization: "Bearer synthetic" },
		}),
	} as Parameters<typeof GET>[0]) as Promise<Response>

test("dedicated token replaces the broad cron credential only on the pricing route", async () => {
	const dedicated = "synthetic-dedicated-pricing-token-only"
	vi.stubEnv("PRICING_BULK_WORKER_TOKEN", dedicated)
	vi.stubEnv("CRON_SECRET", "synthetic-global-cron-credential")
	vi.mocked(verifyCronAuthorization).mockReturnValue("authorized")
	vi.mocked(runPricingBulkJobWorker).mockResolvedValue(
		{} as Awaited<ReturnType<typeof runPricingBulkJobWorker>>
	)
	expect((await invoke()).status).toBe(200)
	expect(verifyCronAuthorization).toHaveBeenCalledWith("Bearer synthetic", dedicated)
})
test("existing deployments without a dedicated token retain cron authorization", async () => {
	vi.stubEnv("PRICING_BULK_WORKER_TOKEN", "")
	vi.stubEnv("CRON_SECRET", "synthetic-global-cron-credential")
	vi.mocked(verifyCronAuthorization).mockReturnValue("unauthorized")
	expect((await invoke()).status).toBe(401)
	expect(verifyCronAuthorization).toHaveBeenCalledWith(
		"Bearer synthetic",
		"synthetic-global-cron-credential"
	)
	expect(runPricingBulkJobWorker).not.toHaveBeenCalled()
})
test("malformed dedicated token fails closed without falling back to the global secret", async () => {
	vi.stubEnv("PRICING_BULK_WORKER_TOKEN", "short")
	expect((await invoke()).status).toBe(503)
	expect(verifyCronAuthorization).not.toHaveBeenCalled()
	expect(runPricingBulkJobWorker).not.toHaveBeenCalled()
})
