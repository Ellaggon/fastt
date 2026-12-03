import { beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ session: vi.fn(), owned: vi.fn(), load: vi.fn() }))
vi.mock("@/lib/auth/providerSessionSurface", () => ({
	getProviderSessionSurfaceFromRequest: mocks.session,
}))
vi.mock("@/container", () => ({ productRepository: { ensureProductOwnedByProvider: mocks.owned } }))
vi.mock("@/lib/provider-verification-workspace", () => ({
	loadProviderVerificationWorkspace: mocks.load,
}))
vi.mock("@/lib/catalog/productVerticalRegistry", () => ({
	getProductVerticalEntry: (productType: string) => ({ vertical: productType }),
}))
import { loadExperienceVerification } from "@/lib/verification/load-experience-verification"
const url = new URL(
	"https://fastt.test/product/tour/verification?requirement=guide&policyVersion=v"
)
beforeEach(() => {
	vi.resetAllMocks()
	mocks.session.mockResolvedValue({
		providerId: "owner",
		permissions: { canManageDocuments: false },
	})
	mocks.owned.mockResolvedValue({ id: "tour", productType: "tour" })
	mocks.load.mockResolvedValue({ canManageDocuments: false })
})
it("requires a session before loading product or evidence", async () => {
	mocks.session.mockResolvedValue(null)
	expect(await loadExperienceVerification(new Request(url), url, "tour")).toMatchObject({
		status: 302,
	})
	expect(mocks.owned).not.toHaveBeenCalled()
	expect(mocks.load).not.toHaveBeenCalled()
})
it("does not load evidence for a foreign or unavailable experience", async () => {
	mocks.owned.mockResolvedValue(null)
	expect(await loadExperienceVerification(new Request(url), url, "tour")).toMatchObject({
		status: 404,
	})
	expect(mocks.owned).toHaveBeenCalledWith("tour", "owner")
	expect(mocks.load).not.toHaveBeenCalled()
})
it("preserves existing document permissions instead of granting upload or reveal", async () => {
	const result = await loadExperienceVerification(new Request(url), url, "tour")
	expect(result).toMatchObject({ model: { canManageDocuments: false } })
	expect(mocks.load.mock.calls[0][0]).toMatchObject({
		providerId: "owner",
		experienceWorkspace: true,
		sessionPermissions: { canManageDocuments: false },
	})
	expect(mocks.load.mock.calls[0][0].url.searchParams.get("experience")).toBe("tour")
})
