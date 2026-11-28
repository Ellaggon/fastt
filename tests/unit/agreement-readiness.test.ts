import { describe, expect, it } from "vitest"
import { agreementReadiness } from "@/modules/financial/domain/agreement-readiness"

const ready = { enabled: true, collectionModel: "property_collect", verified: true, selection: "selected" as const, hasSigner: true }
describe("agreement readiness before supplier actions", () => {
	it("does not infer an empty catalogue from disabled rollout", () => {
		const state = agreementReadiness({ ...ready, enabled: false })
		expect(state.code).toBe("disabled")
		expect(state.detail).toContain("catálogo esté vacío")
		expect(state.canPrepare).toBe(false)
	})
	it.each([
		[{ collectionModel: "undecided" }, "collection_required", "provider"],
		[{ verified: false }, "verification_required", "provider"],
		[{ crossBorder: true }, "cross_border", "fastt"],
		[{ selection: "not_configured" }, "template_missing", "fastt"],
		[{ selection: "conflict" }, "template_conflict", "fastt"],
		[{ selection: "invalid_configuration" }, "template_conflict", "fastt"],
		[{ hasSigner: false }, "signer_required", "fastt"],
		[{ readFailed: true }, "read_failed", "fastt"],
	] as const)("explains prerequisite %j", (change, code, owner) => {
		const state = agreementReadiness({ ...ready, ...change })
		expect(state).toMatchObject({ code, owner, canPrepare: false })
	})
	it("keeps legacy requests distinct from a prepared standard proposal", () => {
		expect(agreementReadiness({ ...ready, current: { status: "requested", standard: false } })).toMatchObject({ code: "legacy_requested", owner: "fastt", canPrepare: false })
		expect(agreementReadiness({ ...ready, current: { status: "requested", standard: true } })).toMatchObject({ code: "prepared", owner: "provider", canPrepare: false })
	})
	it("does not claim an accepted but expired agreement is active", () => {
		const state = agreementReadiness({ ...ready, current: { status: "accepted", standard: true }, validity: "expired" })
		expect(state).toMatchObject({ code: "review_required", title: "Acuerdo vencido", owner: "fastt" })
	})
	it("leaves an old offer available without silently replacing it", () => {
		expect(agreementReadiness({ ...ready, current: { status: "offered", standard: false } }).code).toBe("legacy_offered")
	})
	it("offers preparation only when every prerequisite is known", () => {
		expect(agreementReadiness(ready)).toMatchObject({ code: "ready", canPrepare: true })
		expect(agreementReadiness({ enabled: true, collectionModel: "property_collect" }).canPrepare).toBe(false)
	})
	it("never treats a read error as a missing template or acceptance", () => {
		expect(agreementReadiness({ ...ready, readFailed: true, current: { status: "accepted", standard: true }, validity: "active" }).code).toBe("read_failed")
	})
})
