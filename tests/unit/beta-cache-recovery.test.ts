import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/observability/requestContext", () => ({ recordCacheEvent: vi.fn() }))

describe("beta recovery without remote cache writes", () => {
	beforeEach(() => {
		vi.resetModules()
		for (const key of [
			"UPSTASH_REDIS_REST_URL",
			"UPSTASH_REDIS_REST_TOKEN",
			"REDIS_URL",
			"REDIS_TOKEN",
		])
			vi.stubEnv(key, "")
		vi.stubGlobal(
			"fetch",
			vi.fn(() => {
				throw new Error("Network forbidden in recovery unit tests")
			})
		)
		vi.spyOn(console, "debug").mockImplementation(() => {})
	})
	afterEach(() => {
		vi.unstubAllEnvs()
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	})
	it("rebuilds an empty cache from its source and reuses that value", async () => {
		const cache = await import("@/lib/cache/persistentCache")
		const { readThrough } = await import("@/lib/cache/readThrough")
		const source = vi.fn(async () => ({ revision: 1, available: 3 }))
		expect((await cache.getRuntimeStatus()).activeBackend).toBe("memory")
		expect(await readThrough("beta:fixture", 60, source)).toEqual({ revision: 1, available: 3 })
		await readThrough("beta:fixture", 60, source)
		expect(source).toHaveBeenCalledTimes(1)
		expect(fetch).not.toHaveBeenCalled()
	})
	it("rebuilds after process cache loss rather than fabricating source data", async () => {
		const first = await import("@/lib/cache/persistentCache")
		await first.set("beta:fixture", { revision: 1 }, 60)
		vi.resetModules()
		const cache = await import("@/lib/cache/persistentCache")
		const { readThrough } = await import("@/lib/cache/readThrough")
		expect(await cache.get("beta:fixture")).toBeNull()
		expect(await readThrough("beta:fixture", 60, async () => ({ revision: 2 }))).toEqual({
			revision: 2,
		})
		expect(fetch).not.toHaveBeenCalled()
	})
	it("propagates a missing source instead of treating recovery as successful", async () => {
		const { readThrough } = await import("@/lib/cache/readThrough")
		const source = vi.fn(async () => {
			throw new Error("Source unavailable")
		})
		await expect(readThrough("beta:unavailable", 60, source)).rejects.toThrow("Source unavailable")
		await expect(readThrough("beta:unavailable", 60, source)).rejects.toThrow("Source unavailable")
		expect(source).toHaveBeenCalledTimes(2)
	})
	it("lost rollout dwell state restarts its waiting window, not early expansion", async () => {
		const rollout = await import("@/lib/tours/tourRolloutSharedStore")
		rollout.resetTourRolloutSharedStoreForTests()
		const state = await rollout.loadTourRolloutStageDwell("staging", {})
		expect(
			rollout.evaluateDwellWindow({
				stage: "staging",
				enteredAtMs: state.enteredAtMs,
				nowMs: state.enteredAtMs,
				env: {},
			}).ready
		).toBe(false)
		expect(fetch).not.toHaveBeenCalled()
		rollout.resetTourRolloutSharedStoreForTests()
	})
})
