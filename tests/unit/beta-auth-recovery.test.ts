import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
	cacheRead: vi.fn(),
	cacheWrite: vi.fn(),
	authRead: vi.fn(),
	select: vi.fn(),
	insert: vi.fn(),
}))
vi.mock("@/lib/auth/authCache", () => ({
	getCachedAuthUser: mocks.cacheRead,
	setCachedAuthUser: mocks.cacheWrite,
}))
vi.mock("@/lib/auth/supabaseClient", () => ({ fetchSupabaseUser: mocks.authRead }))
vi.mock("@/shared/infrastructure/db/compat", () => ({
	first: (rows: unknown[]) => rows[0] ?? null,
	db: { select: mocks.select, insert: mocks.insert },
	sql: () => ({}),
	User: { id: "id", email: "email" },
}))

describe("auth recovery from cache loss, with simulated identity service", () => {
	beforeEach(() => {
		vi.resetModules()
		vi.clearAllMocks()
		vi.stubEnv("SUPABASE_URL", "https://fixture.invalid")
		vi.stubEnv("SUPABASE_ANON_KEY", "synthetic-not-a-key")
		vi.stubEnv("LOCAL_QA_AUTH_ENABLED", "false")
		vi.stubGlobal(
			"fetch",
			vi.fn(() => {
				throw new Error("Remote calls forbidden")
			})
		)
		mocks.cacheRead.mockResolvedValue(null)
		mocks.cacheWrite.mockResolvedValue(undefined)
		mocks.authRead.mockResolvedValue({ id: "identity-user", email: "REP@example.invalid" })
		mocks.select.mockImplementation(() => ({
			from: () => ({ where: () => Promise.resolve([{ id: "app-user" }]) }),
		}))
	})
	afterEach(() => {
		vi.unstubAllEnvs()
		vi.unstubAllGlobals()
	})
	it("revalidates a real session token when the auth cache is empty", async () => {
		const { getUserFromRequest } = await import("@/lib/auth/getUserFromRequest")
		const user = await getUserFromRequest(
			new Request("https://fixture.invalid", {
				headers: { authorization: "Bearer synthetic-session" },
			})
		)
		expect(user).toEqual({ id: "app-user", email: "rep@example.invalid" })
		expect(mocks.authRead).toHaveBeenCalledWith("synthetic-session")
		expect(mocks.cacheWrite).toHaveBeenCalledWith(expect.any(String), user)
		expect(fetch).not.toHaveBeenCalled()
	})
	it("does not authorize an invalid identity after cache loss", async () => {
		mocks.authRead.mockResolvedValue(null)
		const { getUserFromRequest } = await import("@/lib/auth/getUserFromRequest")
		expect(
			await getUserFromRequest(
				new Request("https://fixture.invalid", {
					headers: { authorization: "Bearer invalid-fixture" },
				})
			)
		).toBeNull()
		expect(mocks.select).not.toHaveBeenCalled()
		expect(mocks.cacheWrite).not.toHaveBeenCalled()
	})
	it("does not recreate an authenticated user without a session", async () => {
		const { getUserFromRequest } = await import("@/lib/auth/getUserFromRequest")
		expect(await getUserFromRequest(new Request("https://fixture.invalid"))).toBeNull()
		expect(mocks.authRead).not.toHaveBeenCalled()
		expect(mocks.select).not.toHaveBeenCalled()
	})
})
