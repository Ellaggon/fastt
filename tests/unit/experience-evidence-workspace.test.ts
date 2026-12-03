import { describe, expect, it } from "vitest"
import {
	experienceEvidenceHref,
	legacyExperienceEvidenceSelection,
} from "@/lib/verification/experience-evidence-workspace"
import type { ProviderVerificationWorkspaceModel } from "@/lib/provider-verification-workspace"
import { safeExperienceVerificationReturn, safeVerificationReturn } from "@/lib/auth/returnTo"

describe("experience document detail navigation", () => {
	it("adapts legacy types only when an exact current requirement can be selected", () => {
		const data = {
			holderType: "entidad",
			tourResources: [],
			documents: [],
			documentDefinitions: [
				{
					id: "guide-v1",
					key: "bo.tour.guide_credential",
					family: "operational_resources",
					label: "Credencial",
				},
			],
			policyDiagnosis: {
				blockers: [],
				applicableRequirements: [
					{
						key: "guide",
						policyVersionId: "p",
						documentAcceptance: {
							version: 1,
							alternatives: [{ id: "one", allOf: [{ definitionVersionId: "guide-v1" }] }],
						},
					},
				],
			},
		} as unknown as ProviderVerificationWorkspaceModel
		const url = new URL("http://fastt.local/product/a/requirements?type=guide_credential")
		expect(legacyExperienceEvidenceSelection(data, "a", url)?.requirement.key).toBe("guide")
		data.policyDiagnosis!.applicableRequirements!.push({
			...data.policyDiagnosis!.applicableRequirements![0],
			key: "other",
		})
		expect(legacyExperienceEvidenceSelection(data, "a", url)).toBeNull()
	})
	it("preserves exact identity and same-experience publication context through the summary", () => {
		const summary =
			"/product/a/requirements?returnTo=%2Fproduct%2Fa%2Fpreview%3FvariantId%3Dv%26ratePlanId%3Dr"
		const href = experienceEvidenceHref("a", "tour.guide", "policy:1", summary)
		expect(safeVerificationReturn(href)).toBe(href)
		const target = new URL(href, "http://fastt.local")
		expect(target.searchParams.get("requirement")).toBe("tour.guide")
		expect(target.searchParams.get("policyVersion")).toBe("policy:1")
		expect(target.searchParams.get("returnTo")).toBe(summary)
	})
	it.each([
		"https://evil.test/product/a/verification?requirement=x&policyVersion=v",
		"//evil.test/verification",
		"/product/a/verification",
		"/product/a/verification?requirement=x",
		"/admin/cases/x",
		"/product/a\\verification?requirement=x&policyVersion=v",
	])("rejects unrelated or incomplete returns: %s", (value) =>
		expect(safeExperienceVerificationReturn(value)).toBeNull()
	)
	it("drops a cross-product or external nested return", () => {
		const href =
			"/product/a/verification?requirement=x&policyVersion=v&returnTo=%2Fproduct%2Fb%2Frequirements"
		expect(
			new URL(safeExperienceVerificationReturn(href)!, "http://fastt.local").searchParams.has(
				"returnTo"
			)
		).toBe(false)
		expect(experienceEvidenceHref("a", "x", "v", "/product/b/requirements")).not.toContain(
			"returnTo"
		)
	})
})
