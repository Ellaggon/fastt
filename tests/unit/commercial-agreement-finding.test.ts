import { expect, it } from "vitest"
import { commercialAgreementFinding } from "@/modules/financial/domain/commercial-agreement-finding"
it("separates automatic preparation from legacy manual intake", () => {
	expect(
		commercialAgreementFinding({ state: "proposal_requested", hasAgreement: true, standard: true })
	).toMatchObject({ id: "agreement_proposal_ready" })
	expect(
		commercialAgreementFinding({ state: "proposal_requested", hasAgreement: true, standard: false })
	).toMatchObject({ id: "agreement_proposal_requested" })
})
it.each(["expired", "not_started", "review_required", "acceptance_required"])(
	"explains %s without granting a capability",
	(state) => {
		expect(commercialAgreementFinding({ state, hasAgreement: true, standard: true })).toEqual({
			id: `agreement_${state}`,
			action: expect.any(String),
		})
	}
)
it("distinguishes missing proposal and current agreement", () => {
	expect(
		commercialAgreementFinding({
			state: "acceptance_required",
			hasAgreement: false,
			standard: false,
		})?.id
	).toBe("agreement_proposal_required")
	expect(
		commercialAgreementFinding({ state: "active", hasAgreement: true, standard: true })
	).toBeNull()
})
