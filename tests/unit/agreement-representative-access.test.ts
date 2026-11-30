import { afterEach, beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({
	rows: [] as unknown[][],
	insert: vi.fn(),
	update: vi.fn(),
	execute: vi.fn(),
}))
vi.mock("@/lib/provider-invitations", () => ({
	createProviderInvitationToken: () => "synthetic-access-token-only",
}))
vi.mock("@/shared/infrastructure/db/compat", async (original) => {
	const actual = await original<Record<string, unknown>>()
	const tx = {
		select: () => {
			const result = mocks.rows.shift() ?? []
			const chain: any = {
				from: () => chain,
				innerJoin: () => chain,
				where: () => chain,
				for: async () => result,
				then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
			}
			return chain
		},
		execute: mocks.execute,
		insert: (table: unknown) => ({
			values: (values: unknown) => {
				mocks.insert(table, values)
				return {
					returning: async () => [values],
					then: (resolve: any) => Promise.resolve().then(resolve),
				}
			},
		}),
		update: (table: unknown) => ({
			set: (values: unknown) => ({
				where: () => {
					mocks.update(table, values)
					return {
						returning: async () => [{ id: "access", ...(values as object) }],
						then: (resolve: any) => Promise.resolve().then(resolve),
					}
				},
			}),
		}),
	}
	return { ...actual, db: { ...tx, transaction: (callback: any) => callback(tx) } }
})
import { ProviderUser, ProviderInvitation } from "@/shared/infrastructure/db/compat"
import {
	confirmRepresentativeAccess,
	createRepresentativeAccess,
	revokeRepresentativeAccess,
} from "@/modules/financial/infrastructure/repositories/AgreementRepresentativeAccessRepository"
const link = {
	id: "access",
	providerId: "provider",
	email: "signer@example.test",
	role: "agreement_signer",
	token: "synthetic",
	status: "pending",
	expiresAt: new Date("2099-01-01"),
}
beforeEach(() => {
	vi.clearAllMocks()
	mocks.rows = []
	vi.stubEnv("FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED", "true")
})
afterEach(() => vi.unstubAllEnvs())
it("prepares a purpose-specific link without adding a business member", async () => {
	mocks.rows = [[{ id: "provider" }], [{ id: "signer" }], []]
	const saved = await createRepresentativeAccess(
		{ providerId: "provider", email: "signer@example.test", confirmed: true },
		"reviewer"
	)
	expect(saved.role).toBe("agreement_signer")
	expect(saved.status).toBe("pending")
	expect(mocks.insert.mock.calls.some(([table]) => table === ProviderUser)).toBe(false)
	expect(mocks.insert).toHaveBeenCalledTimes(2)
})
it("reuses an existing link and rejects self nomination", async () => {
	mocks.rows = [[{ id: "provider" }], [{ id: "signer" }], [link]]
	expect(
		await createRepresentativeAccess(
			{ providerId: "provider", email: link.email, confirmed: true },
			"reviewer"
		)
	).toEqual(link)
	expect(mocks.insert).not.toHaveBeenCalled()
	mocks.rows = [[{ id: "provider" }], [{ id: "reviewer" }]]
	await expect(
		createRepresentativeAccess(
			{ providerId: "provider", email: link.email, confirmed: true },
			"reviewer"
		)
	).rejects.toThrow("independent_signer_review_required")
})
it.each([
	{ ...link, email: "other@example.test" },
	{ ...link, expiresAt: new Date("2000-01-01") },
	{ ...link, status: "canceled" },
])("rejects a foreign, expired or revoked confirmation", async (row) => {
	mocks.rows = [[row]]
	await expect(
		confirmRepresentativeAccess("synthetic", { id: "signer", email: link.email })
	).rejects.toThrow("representative_access_unavailable")
	expect(mocks.update).not.toHaveBeenCalled()
	expect(mocks.insert).not.toHaveBeenCalled()
})
it("confirms only the limited link, audits it and never grants team membership", async () => {
	mocks.rows = [[link]]
	await confirmRepresentativeAccess("synthetic", { id: "signer", email: link.email })
	expect(mocks.update).toHaveBeenCalledWith(
		ProviderInvitation,
		expect.objectContaining({ status: "accepted" })
	)
	expect(mocks.insert.mock.calls.some(([table]) => table === ProviderUser)).toBe(false)
	expect(mocks.insert).toHaveBeenCalledTimes(1)
	mocks.update.mockClear()
	mocks.insert.mockClear()
	mocks.rows = [[{ ...link, status: "accepted" }], [{ id: "access" }]]
	await confirmRepresentativeAccess("synthetic", { id: "signer", email: link.email })
	expect(mocks.update).not.toHaveBeenCalled()
	expect(mocks.insert).not.toHaveBeenCalled()
})
it("revokes the link without deleting history", async () => {
	mocks.rows = [[{ ...link, status: "accepted" }]]
	await revokeRepresentativeAccess("provider", "access", "reviewer")
	expect(mocks.update).toHaveBeenCalledWith(
		ProviderInvitation,
		expect.objectContaining({ status: "canceled" })
	)
	expect(mocks.insert).toHaveBeenCalledTimes(1)
})
it("does not transfer a confirmed link to a different account reusing the email", async () => {
	mocks.rows = [[{ ...link, status: "accepted" }], []]
	await expect(
		confirmRepresentativeAccess("synthetic", { id: "different-account", email: link.email })
	).rejects.toThrow("representative_access_unavailable")
	expect(mocks.update).not.toHaveBeenCalled()
})
