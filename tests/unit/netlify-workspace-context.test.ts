import { afterEach, beforeEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
	user: vi.fn(),
	provider: vi.fn(),
	preference: vi.fn(),
	fullSidebar: vi.fn(),
	lightSidebar: vi.fn(),
	where: vi.fn(),
}))
vi.mock("@/lib/auth/getUserFromRequest", () => ({ getUserFromRequest: mocks.user }))
vi.mock("@/lib/auth/providerSessionSurface", () => ({ getProviderSessionSurfaceFromRequest: mocks.provider }))
vi.mock("@/lib/providerUserWorkspacePreference", () => ({ getProviderUserWorkspacePreferenceRead: mocks.preference }))
vi.mock("@/lib/dashboard/providerSidebarReadiness", () => ({
	getProviderSidebarData: mocks.fullSidebar,
	getProviderSidebarFallbackData: mocks.lightSidebar,
}))
vi.mock("@/shared/infrastructure/db/compat", () => ({
	Provider: { id: "id", displayName: "displayName", legalName: "legalName" },
	eq: vi.fn(),
	db: { select: () => ({ from: () => ({ where: mocks.where }) }) },
}))

import { buildWorkspaceRequestContext } from "@/lib/dashboard/workspaceRequestContext"

beforeEach(() => {
	vi.clearAllMocks()
	mocks.user.mockResolvedValue({ id: "user-a", email: "qa@example.com" })
	mocks.provider.mockResolvedValue({ providerId: "provider-a", role: "staff" })
	mocks.preference.mockResolvedValue({ schemaAvailable: true, experience: "professional" })
	mocks.fullSidebar.mockResolvedValue({ productTypes: ["tour"] })
	mocks.lightSidebar.mockResolvedValue({ productTypes: ["tour"], summaries: {} })
	mocks.where.mockResolvedValue([{ displayName: "Test provider" }])
	vi.stubEnv("FASTT_DATA_ENV", "staging")
	vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "true")
})

afterEach(() => vi.unstubAllEnvs())

it("uses scoped navigation without optional commercial metrics in Netlify evaluation", async () => {
	const context = await buildWorkspaceRequestContext(new Request("https://branch--fastt-netlify-evaluation.netlify.app/catalog/tours"))
	expect(await context.sidebarDataPromise).toMatchObject({ productTypes: ["tour"] })
	expect(await context.businessNamePromise).toBe("Test provider")
	expect(context.provider?.role).toBe("staff")
	expect(mocks.lightSidebar).toHaveBeenCalledWith("provider-a", {
		userId: "user-a", providerRole: "staff", workspaceExperience: "professional",
	})
	expect(mocks.fullSidebar).not.toHaveBeenCalled()
})

it("preserves full sidebar metrics on other hosts", async () => {
	const context = await buildWorkspaceRequestContext(new Request("https://fastt.example.com/catalog/tours"))
	await context.sidebarDataPromise
	expect(mocks.fullSidebar).toHaveBeenCalledOnce()
	expect(mocks.lightSidebar).not.toHaveBeenCalled()
})
