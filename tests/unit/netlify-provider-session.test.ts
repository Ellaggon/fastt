import { afterEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => {
	const limit = vi.fn()
	const query = {
		from: vi.fn().mockReturnThis(),
		innerJoin: vi.fn().mockReturnThis(),
		where: vi.fn().mockReturnThis(),
		limit,
	}
	return { limit, select: vi.fn(() => query), heal: vi.fn(), link: vi.fn() }
})
vi.mock("@/shared/infrastructure/db/compat", () => ({
	db: { select: mocks.select },
	first: (rows: unknown[]) => rows[0],
	and: vi.fn(),
	eq: vi.fn(),
	Provider: {},
	ProviderUser: {},
}))
vi.mock("@/container", () => ({
	providerRepository: {
		healProviderUserRoleIfNeeded: mocks.heal,
		ensureProviderUserOwnerLink: mocks.link,
	},
}))
vi.mock("@/lib/auth/getUserFromRequest", () => ({
	getSessionIdFromRequest: () => "test-session",
	getUserFromRequest: vi.fn(),
	resolveLocalQaAuthUser: vi.fn(),
}))
import { getProviderSessionSurfaceFromRequest } from "@/lib/auth/providerSessionSurface"

afterEach(() => vi.unstubAllEnvs())

it("reuses the membership only within the same read-only request", async () => {
	vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "true")
	vi.stubEnv("FASTT_DATA_ENV", "staging")
	mocks.limit.mockClear()
	mocks.limit.mockResolvedValue([{ providerId: "provider", role: "staff" }])
	const url = "https://branch--fastt-netlify-evaluation.netlify.app/dashboard"
	const request = new Request(url)
	const user = { id: "user", email: "user@example.com" }
	const results = await Promise.all([
		getProviderSessionSurfaceFromRequest(request, user),
		getProviderSessionSurfaceFromRequest(request, user),
	])
	expect(results[0]).toEqual(results[1])
	expect(mocks.limit).toHaveBeenCalledTimes(1)
	mocks.limit.mockResolvedValue([])
	expect(await getProviderSessionSurfaceFromRequest(new Request(url), user)).toBeNull()
	expect(mocks.limit).toHaveBeenCalledTimes(2)
})

it.each(["staff", null])(
	"reads existing Netlify membership without granting access: %s",
	async (role) => {
		vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "true")
		vi.stubEnv("FASTT_DATA_ENV", "staging")
		mocks.limit.mockResolvedValue(role ? [{ providerId: "provider", role }] : [])
		const surface = await getProviderSessionSurfaceFromRequest(
			new Request("https://branch--fastt-netlify-evaluation.netlify.app/dashboard"),
			{ id: "user", email: "user@example.com" }
		)
		if (role) expect(surface).toMatchObject({ providerId: "provider", role: "staff" })
		else expect(surface).toBeNull()
		expect(mocks.heal).not.toHaveBeenCalled()
		expect(mocks.link).not.toHaveBeenCalled()
	}
)
