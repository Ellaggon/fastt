import type { APIContext } from "astro"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GET } from "@/pages/api/cron/booking-notifications"

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), publish: vi.fn() }))
vi.mock("@/lib/provider-external-calendar-scheduler", () => ({
	verifyCronAuthorization: mocks.authorize,
}))
vi.mock("@/lib/email/bookingNotifications", () => ({
	publishBookingNotifications: mocks.publish,
}))

const call = () =>
	GET({
		request: new Request("https://fastt.example.test/api/cron/booking-notifications"),
	} as APIContext)

describe("booking notifications cron", () => {
	beforeEach(() => {
		vi.resetAllMocks()
		vi.stubEnv("FASTT_BOOKING_NOTIFICATION_SCHEDULER_ENABLED", "false")
	})
	afterEach(() => vi.unstubAllEnvs())

	it.each([
		["unauthorized", 401],
		["misconfigured", 503],
	])("does not process queued mail when authorization is %s", async (auth, status) => {
		mocks.authorize.mockReturnValue(auth)
		expect((await call()).status).toBe(status)
		expect(mocks.publish).not.toHaveBeenCalled()
	})

	it("returns the authorized worker summary without caching it", async () => {
		vi.stubEnv("FASTT_BOOKING_NOTIFICATION_SCHEDULER_ENABLED", "true")
		mocks.authorize.mockReturnValue("authorized")
		const summary = { disabled: false, accepted: 0, failed: 1, logged: 0 }
		mocks.publish.mockResolvedValue(summary)
		const response = await call()
		expect(response.headers.get("cache-control")).toBe("no-store")
		expect(await response.json()).toEqual(summary)
		expect(mocks.publish).toHaveBeenCalledOnce()
	})
	it("does not process mail until the operational scheduler is enabled", async () => {
		mocks.authorize.mockReturnValue("authorized")
		expect(await (await call()).json()).toEqual({ disabled: true })
		expect(mocks.publish).not.toHaveBeenCalled()
	})
})
