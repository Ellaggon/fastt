import { beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ rows: [] as unknown[][], create: vi.fn() }))
vi.mock("@/lib/provider-support", async (original) => ({
	...(await original<Record<string, unknown>>()),
	createProviderSupport: mocks.create,
}))
vi.mock("@/shared/infrastructure/db/compat", async (original) => {
	const actual = await original<Record<string, unknown>>()
	return {
		...actual,
		db: {
			select: () => {
				const rows = mocks.rows.shift() ?? []
				const query: any = {
					from: () => query,
					innerJoin: () => query,
					where: () => query,
					orderBy: () => query,
					limit: () => query,
					then: (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject),
				}
				return query
			},
		},
	}
})
import { requestMfaRecovery, MFA_RECOVERY_MESSAGE } from "@/lib/auth/mfaRecovery"
const input = {
	user: { id: "account", email: "owner@example.test" },
	providerId: "provider",
	requestKey: "a1111111-1111-4111-8111-111111111111",
	confirmed: true,
}
beforeEach(() => {
	vi.clearAllMocks()
	mocks.rows = []
	mocks.create.mockResolvedValue({ id: "new", created: true })
})
it("rejects unrelated businesses and missing explicit confirmation", async () => {
	mocks.rows = [[], []]
	await expect(requestMfaRecovery(input)).rejects.toThrow("forbidden")
	await expect(requestMfaRecovery({ ...input, confirmed: false })).rejects.toThrow(
		"confirmation_required"
	)
	expect(mocks.create).not.toHaveBeenCalled()
})
it("reuses an open request instead of creating another one", async () => {
	mocks.rows = [
		[{ id: "provider" }],
		[],
		[{ request: { id: "existing", providerId: "provider", status: "open" } }],
		[],
	]
	expect(await requestMfaRecovery(input)).toEqual({ id: "existing", created: false })
	expect(mocks.create).not.toHaveBeenCalled()
})
it("routes recovery to existing support without declaring identity verified", async () => {
	mocks.rows = [[{ id: "provider" }], [], []]
	await requestMfaRecovery(input)
	expect(mocks.create).toHaveBeenCalledWith(
		expect.objectContaining({
			userId: "account",
			providerId: "provider",
			topic: "other",
			line: "account",
			body: MFA_RECOVERY_MESSAGE,
		})
	)
})
