import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
	user: vi.fn(),
	provider: vi.fn(),
	update: vi.fn(),
}))
vi.mock("@/container", () => ({ providerV2Repository: {} }))
vi.mock("@/lib/auth/getUserFromRequest", () => ({ getUserFromRequest: mocks.user }))
vi.mock("@/lib/auth/getProviderIdFromRequest", () => ({ getProviderIdFromRequest: mocks.provider }))
vi.mock("@/lib/cache/invalidation", () => ({
	invalidateProvider: vi.fn(),
	invalidateProviderGovernance: vi.fn(),
}))
vi.mock("@/modules/catalog/public", () => ({ updateProviderIdentityV2: mocks.update }))
vi.mock("@/lib/provider-holder-profile", () => ({
	collectionModelForIdentitySave: vi.fn(),
	HolderDeclarationRequiredError: class extends Error {},
	readProviderHolderProfile: vi.fn(),
	resolveHolderDeclarationForSubmit: vi.fn().mockResolvedValue(null),
	saveProviderHolderProfile: vi.fn(),
}))

import { POST } from "@/pages/api/providers/[id]"

const user = { id: "synthetic-provider-user", email: "synthetic@fastt.test" }
function context(providerId = "synthetic-provider") {
	const form = new FormData()
	form.set("displayName", "Synthetic provider")
	form.set("legalName", "Synthetic legal name")
	return {
		request: new Request(`http://localhost/api/providers/${providerId}`, {
			method: "POST",
			body: form,
		}),
		params: { id: providerId },
		cookies: { set: vi.fn() },
	} as any
}

describe("provider identity save session continuity", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		mocks.user.mockResolvedValue(user)
		mocks.provider.mockImplementation(async (_request, authenticatedUser) =>
			authenticatedUser === user ? "synthetic-provider" : null
		)
		mocks.update.mockResolvedValue({ providerId: "synthetic-provider" })
	})

	it("reuses the authenticated identity when resolving the provider", async () => {
		const ctx = context()
		const response = await POST(ctx)
		expect(response.status).toBe(200)
		expect(mocks.user).toHaveBeenCalledTimes(1)
		expect(mocks.provider).toHaveBeenCalledWith(ctx.request, user)
		expect(mocks.update).toHaveBeenCalledTimes(1)
	})

	it("does not resolve or write a provider without an authenticated user", async () => {
		mocks.user.mockResolvedValue(null)
		expect((await POST(context())).status).toBe(401)
		expect(mocks.provider).not.toHaveBeenCalled()
		expect(mocks.update).not.toHaveBeenCalled()
	})

	it("rejects a different provider without writing", async () => {
		expect((await POST(context("other-provider"))).status).toBe(403)
		expect(mocks.update).not.toHaveBeenCalled()
	})

	it("keeps a missing membership closed", async () => {
		mocks.provider.mockResolvedValue(null)
		expect((await POST(context())).status).toBe(404)
		expect(mocks.update).not.toHaveBeenCalled()
	})
})
