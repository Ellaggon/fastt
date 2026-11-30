import { beforeEach, expect, it, vi } from "vitest"
import type { APIContext } from "astro"
const mocks = vi.hoisted(() => ({
	provider: vi.fn(),
	generate: vi.fn(),
	offer: vi.fn(),
	requestReview: vi.fn(),
	accept: vi.fn(),
	auth: vi.fn(),
	mfa: vi.fn(),
	authorize: vi.fn(),
	revoke: vi.fn(),
}))
vi.mock("@/lib/auth/requireProvider", () => ({ requireProviderSessionSurface: mocks.provider }))
vi.mock("@/lib/auth/internal-authorization", () => ({ requireInternalPermission: mocks.auth }))
vi.mock("@/lib/auth/internal-step-up", () => ({
	requireRecentInternalAuthentication: mocks.mfa,
	requireRecentSessionAuthentication: mocks.mfa,
}))
vi.mock("@/lib/cache/invalidation", () => ({
	invalidateProvider: vi.fn(),
	invalidateProviderGovernance: vi.fn(),
}))
vi.mock("@/modules/financial/commercial-agreements", async (original) => ({
	...(await original<Record<string, unknown>>()),
	acceptCommercialAgreement: mocks.accept,
}))
vi.mock(
	"@/modules/financial/infrastructure/repositories/StandardCommercialAgreementRepository",
	() => ({
		prepareStandardCommercialAgreement: mocks.generate,
		presentStandardCommercialAgreement: mocks.offer,
		requestStandardCommercialAgreementReview: mocks.requestReview,
	})
)
vi.mock(
	"@/modules/financial/infrastructure/repositories/CommercialAgreementSignerRepository",
	async (original) => ({
		...(await original<Record<string, unknown>>()),
		recordSigningAuthorization: mocks.authorize,
		revokeSigningAuthorization: mocks.revoke,
	})
)
import { POST as prepare } from "@/pages/api/provider/settings/standard-commercial-agreement"
import { POST as review, DELETE as revoke } from "@/pages/api/admin/commercial-agreement-signers"
const request = (body: unknown, origin = "http://localhost:4321") =>
	({
		request: new Request("http://localhost:4321/api/test", {
			method: "POST",
			headers: { "Origin": origin, "Content-Type": "application/json" },
			body: JSON.stringify(body),
		}),
	}) as APIContext
const reviewInput = {
	providerId: "provider-test",
	signerUserId: "signer-test",
	documentId: "document-test",
	reviewReference: "synthetic-review",
	validUntil: "2030-01-01T00:00:00Z",
	confirmedAuthority: true,
}
beforeEach(() => {
	vi.resetAllMocks()
	mocks.provider.mockResolvedValue({
		user: { id: "session-user" },
		provider: { providerId: "session-provider", permissions: { canEditProfile: true } },
	})
	mocks.generate.mockResolvedValue({
		reused: false,
		agreement: { id: "prepared-test", status: "requested" },
	})
	mocks.auth.mockResolvedValue({ user: { id: "reviewer-test" } })
	mocks.authorize.mockResolvedValue({ id: "authorization-test" })
	mocks.revoke.mockResolvedValue({ id: "authorization-test" })
	mocks.offer.mockResolvedValue({ id: "prepared-test", status: "offered" })
	mocks.accept.mockResolvedValue({ id: "prepared-test", status: "accepted" })
	mocks.requestReview.mockResolvedValue({ agreement: { id: "review-test", status: "requested" } })
})
it("requests exception review without offering or accepting an agreement", async () => {
	const response = await prepare(
		request({ action: "review", reason: "Synthetic authority needs review" })
	)
	expect(response.status).toBe(200)
	expect(mocks.requestReview).toHaveBeenCalledWith({
		agreementId: undefined,
		reason: "Synthetic authority needs review",
		providerId: "session-provider",
		actorUserId: "session-user",
	})
	expect(mocks.offer).not.toHaveBeenCalled()
	expect(mocks.accept).not.toHaveBeenCalled()
	expect(await response.json()).toMatchObject({
		redirectTo: "/provider/settings/commercial-agreement?scope=tour&notice=review_requested",
	})
})
it("takes provider and requester from the session, never the client", async () => {
	const result = await prepare(
		request({ signerUserId: "signer-test", authorizationId: "authorization-test" })
	)
	expect(mocks.generate).toHaveBeenCalledWith({
		providerId: "session-provider",
		actorUserId: "session-user",
		signerUserId: "signer-test",
		authorizationId: "authorization-test",
	})
	expect(await result.json()).toMatchObject({ status: "requested", offered: false })
	expect(result.headers.get("cache-control")).toBe("no-store")
	expect(
		(await prepare(request({ signerUserId: "s", authorizationId: "a", providerId: "foreign" })))
			.status
	).toBe(422)
})
it("rejects cross-origin generation and unauthorized provider managers", async () => {
	expect((await prepare(request({}, "https://external.test"))).status).toBe(403)
	expect(mocks.provider).not.toHaveBeenCalled()
	mocks.provider.mockResolvedValue({
		user: { id: "u" },
		provider: { providerId: "p", permissions: {} },
	})
	expect((await prepare(request({}))).status).toBe(403)
	expect(mocks.generate).not.toHaveBeenCalled()
})
it("requires scoped review permission, MFA and explicit attestation for a signer binding", async () => {
	expect((await review(request(reviewInput))).status).toBe(200)
	expect(mocks.auth).toHaveBeenCalledWith(expect.any(Request), "provider.verification.review", {
		type: "provider",
		id: "provider-test",
	})
	expect(mocks.mfa).toHaveBeenCalledOnce()
	expect(mocks.authorize).toHaveBeenCalledWith(reviewInput, "reviewer-test")
})
it("does not write a signer binding when permission, MFA or attestation is missing", async () => {
	mocks.auth.mockRejectedValueOnce(new Response(null, { status: 403 }))
	expect((await review(request(reviewInput))).status).toBe(403)
	mocks.mfa.mockRejectedValueOnce(new Response(null, { status: 428 }))
	expect((await review(request(reviewInput))).status).toBe(428)
	expect((await review(request({ ...reviewInput, confirmedAuthority: false }))).status).toBe(422)
	expect(mocks.authorize).not.toHaveBeenCalled()
})

it("revokes only with scoped review permission and MFA", async () => {
	const input = {
		providerId: "provider-test",
		authorizationId: "authorization-test",
		reason: "Synthetic revocation",
	}
	expect((await revoke(request(input))).status).toBe(200)
	expect(mocks.revoke).toHaveBeenCalledWith(input, "reviewer-test")
	expect(mocks.mfa).toHaveBeenCalledOnce()
	mocks.revoke.mockClear()
	mocks.mfa.mockRejectedValueOnce(new Response(null, { status: 428 }))
	expect((await revoke(request(input))).status).toBe(428)
	expect(mocks.revoke).not.toHaveBeenCalled()
})

it("requires an authenticated provider and explicit consent, without mandatory provider MFA", async () => {
	const input = {
		action: "accept",
		agreementId: "prepared-test",
		termsHash: "a".repeat(64),
		consent: true,
	}
	expect((await prepare(request({ ...input, consent: false }))).status).toBe(422)
	expect((await prepare(request({ ...input, standardAcceptanceMfaVerified: true }))).status).toBe(
		422
	)
	expect((await prepare(request(input))).status).toBe(200)
	expect(mocks.accept).toHaveBeenCalledWith(
		expect.objectContaining({
			providerId: "session-provider",
			userId: "session-user",
			termsHash: input.termsHash,
			consent: true,
			providerSessionAuthenticated: true,
		})
	)
	expect(mocks.mfa).not.toHaveBeenCalled()
})

it("lets a named signer reach authority validation without profile-edit permissions", async () => {
	mocks.provider.mockResolvedValue({
		user: { id: "session-signer" },
		provider: { providerId: "session-provider", permissions: { canEditProfile: false } },
	})
	const input = {
		action: "accept",
		agreementId: "prepared-test",
		termsHash: "a".repeat(64),
		consent: true,
	}
	expect((await prepare(request(input))).status).toBe(200)
	expect(mocks.mfa).not.toHaveBeenCalled()
	expect(mocks.accept).toHaveBeenCalledWith(
		expect.objectContaining({
			userId: "session-signer",
			requireReviewedSigningAuthority: true,
		})
	)
	expect(
		(
			await prepare(
				request({ action: "offer", agreementId: "prepared-test", termsHash: "a".repeat(64) })
			)
		).status
	).toBe(403)
	expect(
		(await prepare(request({ signerUserId: "session-signer", authorizationId: "a" }))).status
	).toBe(403)
	expect(mocks.generate).not.toHaveBeenCalled()
	expect(mocks.offer).not.toHaveBeenCalled()
})

it("does not bypass a missing authenticated session for a signer", async () => {
	mocks.provider.mockResolvedValue({
		user: { id: "session-signer" },
		provider: { providerId: "session-provider", permissions: {} },
	})
	const input = {
		action: "accept",
		agreementId: "prepared-test",
		termsHash: "a".repeat(64),
		consent: true,
	}
	mocks.provider.mockRejectedValueOnce(new Response(null, { status: 401 }))
	expect((await prepare(request(input))).status).toBe(401)
	expect(mocks.accept).not.toHaveBeenCalled()
})
