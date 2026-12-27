import { beforeEach, expect, it, vi } from "vitest"
import { POST } from "@/pages/api/admin/providers/resolve-tour-dispute"
const { step, grant, write } = vi.hoisted(() => ({ step: vi.fn(), grant: vi.fn(), write: vi.fn() }))
vi.mock("@/lib/auth/internal-authorization", () => ({ requireInternalPermission: grant }))
vi.mock("@/lib/auth/internal-step-up", () => ({ requireRecentInternalAuthentication: step }))
vi.mock("@/lib/tours/service-records", () => ({ tourRecordsEnabled: () => true }))
vi.mock("@/lib/tours/resolve-service-dispute", async (original) => ({
	...(await original<typeof import("@/lib/tours/resolve-service-dispute")>()),
	resolveServiceDispute: write,
}))
const data = {
	providerId: "p",
	bookingId: crypto.randomUUID(),
	disputeId: crypto.randomUUID(),
	decision: "completed",
	evidenceRef: "qa:1",
	reason: "Caso de prueba documentado",
}
function call(input = data) {
	return POST({
		request: new Request("https://fastt.test/api/admin/providers/resolve-tour-dispute", {
			method: "POST",
			headers: { "origin": "https://fastt.test", "Content-Type": "application/json" },
			body: JSON.stringify(input),
		}),
	} as any)
}
beforeEach(() => {
	vi.resetAllMocks()
	grant.mockResolvedValue({ user: { id: "staff" } })
	write.mockResolvedValue("resolved")
})
it("checks provider scope and MFA before writing", async () => {
	expect((await call()).status).toBe(200)
	expect(grant).toHaveBeenCalledWith(expect.anything(), "case.decision.approve_high_risk", {
		type: "provider",
		id: "p",
	})
	expect(step).toHaveBeenCalledOnce()
	expect(write).toHaveBeenCalledWith(data, "staff")
})
it("rejects missing evidence, missing permissions and missing MFA", async () => {
	expect((await call({ ...data, evidenceRef: "" })).status).toBe(400)
	grant.mockRejectedValueOnce(new Response(null, { status: 403 }))
	expect((await call()).status).toBe(403)
	step.mockRejectedValueOnce(new Response(null, { status: 401 }))
	expect((await call()).status).toBe(401)
	expect(write).not.toHaveBeenCalled()
})
