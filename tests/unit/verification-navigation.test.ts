import { describe, expect, it } from "vitest"
import { buildProviderTrustMap } from "@/lib/provider-trust-map"
import {
	buildTourVerificationPlaybook,
	copyVerificationNavigationQuery,
	resolveVerificationNavigation,
	resolveVerificationExperience,
	summarizeVerificationPlaybook,
	verificationNavigationHref,
	verificationTabsFor,
	tourDocumentWorkspaceHref,
	tourEvidenceReturnHref,
	verificationOperationalSummary,
	tourBusinessVerificationState,
} from "@/lib/verification/navigation"

const base = "https://fastt.test/provider/settings/verification"

describe("fiscal status is independent from identity approval", () => {
	it.each([
		["requires_attention", "requires_changes"],
		["pending", "in_review"],
		["not_configured", "not_started"],
		["verified", "ready"],
	] as const)("keeps fiscal %s unchanged across identity states", (fiscalStatus, expected) => {
		for (const accountStatus of ["rejected", "pending", "approved"] as const) {
			for (const identity of ["requires_changes", "in_review", "ready"] as const) {
				const links = buildProviderTrustMap({
					accountStatus,
					fiscalStatus,
					documentsComplete: identity === "ready",
					hasRejectedDocs: identity === "requires_changes",
					hasSubmittedDocs: identity === "in_review",
				})
				const fiscal = links.find((link) => link.id === "fiscal")!.uiState
				expect(fiscal).toBe(expected)
				const tabs = buildTourVerificationPlaybook({
					tabs: ["identity", "business", "fiscal"],
					hrefFor: (tab) => `?tab=${tab}`,
					identity,
					registration: "requires_changes",
					fiscal,
					payments: "not_started",
					activity: [],
					safety: [],
					contextComplete: false,
				})
				expect(tabs.find((tab) => tab.id === "fiscal")?.uiState).toBe(expected)
			}
		}
	})
})

describe("independent identity and business results", () => {
	const profile = {
		legalNameComplete: true,
		holderType: "persona_natural" as const,
		holderCountry: "BO",
		holderInReview: false,
		accountStatus: "approved",
		registration: null,
	}
	it("does not request company registration from a natural person", () => {
		expect(tourBusinessVerificationState(profile)).toBe("ready")
	})
	it("keeps an entity with undefined requirements unevaluated", () => {
		expect(tourBusinessVerificationState({ ...profile, holderType: "entidad" })).toBe(
			"not_evaluable"
		)
	})
	it.each([
		[{ holderInReview: true }, "in_review"],
		[{ accountStatus: "pending" }, "in_review"],
		[{ accountStatus: "rejected" }, "requires_changes"],
		[{ holderType: null }, "action_needed"],
		[{ holderCountry: null }, "action_needed"],
	] as const)("uses the actual operator state: %j", (change, expected) => {
		expect(tourBusinessVerificationState({ ...profile, ...change })).toBe(expected)
	})
	it("does not fold a rejected registration into verified identity", () => {
		const tabs = buildTourVerificationPlaybook({
			tabs: ["identity", "business", "fiscal"],
			hrefFor: (tab) => `?tab=${tab}`,
			identity: "ready",
			registration: "requires_changes",
			fiscal: "in_review",
			payments: "not_started",
			activity: [],
			safety: [],
			contextComplete: false,
		})
		expect(tabs.map((tab) => tab.uiState)).toEqual(["ready", "requires_changes", "in_review"])
		expect(verificationOperationalSummary(tabs)).toMatchObject({ completedCount: 1, totalCount: 3 })
	})
})

describe("verification navigation by business line", () => {
	it("keeps four lodging tabs and separates the three tour business requirements", () => {
		expect(verificationTabsFor("lodging")).toEqual(["identity", "business", "fiscal", "payments"])
		expect(verificationTabsFor("tour")).toEqual(["identity", "business", "fiscal"])
	})

	it("preserves each line's last tab and the selected experience when switching", () => {
		const url = new URL(`${base}?line=tour&tab=safety&experience=tour-2&lodgingTab=business`)
		const tour = resolveVerificationNavigation({
			url,
			lines: ["lodging", "tour"],
			experienceIds: ["tour-1", "tour-2"],
			fasttCollects: false,
		})
		expect(tour).toMatchObject({ line: "tour", tab: "identity", experienceId: "tour-2" })
		const lodgingHref = verificationNavigationHref({ url, navigation: tour, line: "lodging" })
		const lodgingUrl = new URL(lodgingHref, base)
		expect(lodgingUrl.searchParams.get("tab")).toBe("business")
		expect(lodgingUrl.searchParams.get("tourTab")).toBe("identity")
		expect(lodgingUrl.searchParams.get("experience")).toBe("tour-2")
		const lodging = resolveVerificationNavigation({
			url: lodgingUrl,
			lines: ["lodging", "tour"],
			experienceIds: ["tour-1", "tour-2"],
			fasttCollects: false,
		})
		const returnUrl = new URL(
			verificationNavigationHref({ url: lodgingUrl, navigation: lodging, line: "tour" }),
			base
		)
		expect(returnUrl.searchParams.get("tab")).toBe("identity")
		expect(returnUrl.searchParams.get("experience")).toBe("tour-2")
	})

	it("rejects a foreign experience and an unavailable business line", () => {
		const url = new URL(`${base}?line=tour&tab=payments&experience=foreign`)
		expect(
			resolveVerificationNavigation({
				url,
				lines: ["tour"],
				experienceIds: ["mine"],
				fasttCollects: false,
			})
		).toMatchObject({ line: "tour", tab: "identity", experienceId: null })
		expect(
			resolveVerificationNavigation({
				url,
				lines: ["lodging"],
				experienceIds: [],
				fasttCollects: false,
			})
		).toMatchObject({ line: "lodging", tab: "payments", experienceId: null })
	})

	it("routes old fiscal and business links into the selected line", () => {
		const fiscal = resolveVerificationNavigation({
			url: new URL(`${base}/fiscal`),
			lines: ["tour"],
			experienceIds: [],
			fasttCollects: false,
		})
		expect(fiscal.tab).toBe("fiscal")
		const identity = resolveVerificationNavigation({
			url: new URL(`${base}?type=government_id`),
			lines: ["tour"],
			experienceIds: [],
			fasttCollects: false,
		})
		expect(identity.tab).toBe("identity")
		const business = resolveVerificationNavigation({
			url: new URL(`${base}?type=business_registration`),
			lines: ["tour"],
			experienceIds: [],
			fasttCollects: false,
		})
		expect(business.tab).toBe("business")
	})

	it("retains line, tab and experience through a form redirect without copying unrelated input", () => {
		const source = new URL(`${base}?line=tour&tab=activity&experience=tour-2&result=forged`)
		const redirect = copyVerificationNavigationQuery(new URL(`${base}?result=submitted`), source)
		expect(redirect.searchParams.get("line")).toBe("tour")
		expect(redirect.searchParams.get("tab")).toBe("activity")
		expect(redirect.searchParams.get("experience")).toBe("tour-2")
		expect(redirect.searchParams.get("result")).toBe("submitted")
	})

	it("shows identity as En revisión when the playbook passes in_review for holder changes", () => {
		const tabs = buildTourVerificationPlaybook({
			tabs: ["identity", "activity", "safety", "fiscal"],
			hrefFor: (tab) => `/provider/settings/verification?line=tour&tab=${tab}`,
			identity: "in_review",
			registration: "action_needed",
			fiscal: "not_started",
			payments: "not_started",
			activity: ["not_started"],
			safety: [],
			contextComplete: false,
		})
		expect(tabs.find((tab) => tab.id === "identity")?.stateLabel).toBe("En revisión")
	})

	it("shows identity as Completar when the ID slot is missing even if registration is in review", () => {
		const tabs = buildTourVerificationPlaybook({
			tabs: ["identity", "activity", "safety", "fiscal"],
			hrefFor: (tab) => `/provider/settings/verification?line=tour&tab=${tab}`,
			identity: "action_needed",
			registration: "in_review",
			fiscal: "not_started",
			payments: "not_started",
			activity: ["not_started"],
			safety: [],
			contextComplete: false,
		})
		expect(tabs.find((tab) => tab.id === "identity")?.stateLabel).toBe("Completar")
	})

	it("does not present safety as ready before the tour context can be evaluated", () => {
		const tabs = buildTourVerificationPlaybook({
			tabs: ["identity", "activity", "safety", "fiscal"],
			hrefFor: (tab) => `/provider/settings/verification?line=tour&tab=${tab}`,
			identity: "ready",
			registration: null,
			fiscal: "in_review",
			payments: "not_started",
			activity: ["not_started"],
			safety: [],
			contextComplete: false,
		})
		expect(tabs.map((tab) => [tab.id, tab.stateLabel])).toEqual([
			["identity", "Verificado"],
			["activity", "Completar operación"],
			["safety", "Completar operación"],
			["fiscal", "En revisión"],
		])
		expect(summarizeVerificationPlaybook(tabs)).toMatchObject({
			readyCount: 1,
			totalCount: 4,
			inReviewCount: 1,
			actionRequiredCount: 1,
			notStartedCount: 0,
			notEvaluableCount: 1,
		})
	})

	it("excludes non-applicable safety from the denominator after context is complete", () => {
		const tabs = buildTourVerificationPlaybook({
			tabs: ["identity", "activity", "safety", "fiscal"],
			hrefFor: (tab) => `/verification?tab=${tab}`,
			identity: "ready",
			registration: null,
			fiscal: "ready",
			payments: "not_started",
			activity: ["ready"],
			safety: [],
			contextComplete: true,
			policyResolved: true,
		})
		expect(tabs.find((tab) => tab.id === "safety")?.stateLabel).toBe("Sin requisitos adicionales")
		expect(summarizeVerificationPlaybook(tabs)).toMatchObject({
			readyCount: 3,
			totalCount: 3,
			readinessPercent: 100,
		})
	})

	it("keeps safety unevaluable while its commercial policy is unresolved", () => {
		const tabs = buildTourVerificationPlaybook({
			tabs: ["activity", "safety"],
			hrefFor: (tab) => `/verification?tab=${tab}`,
			identity: "ready",
			registration: null,
			fiscal: "ready",
			payments: "not_started",
			activity: ["ready"],
			safety: [],
			contextComplete: true,
			policyResolved: false,
		})
		expect(tabs.find((tab) => tab.id === "safety")?.stateLabel).toBe("Requisitos por definir")
		expect(summarizeVerificationPlaybook(tabs)).toMatchObject({
			readyCount: 0,
			totalCount: 2,
			notEvaluableCount: 2,
			readinessPercent: 0,
		})
	})
	it.each([true, false, undefined])(
		"distinguishes resolved, unresolved and unknown policy: %s",
		(policyResolved) => {
			const tabs = buildTourVerificationPlaybook({
				tabs: ["activity", "safety"],
				hrefFor: (tab) => `?tab=${tab}`,
				identity: "ready",
				registration: null,
				fiscal: "ready",
				payments: "not_started",
				activity: [],
				safety: [],
				contextComplete: true,
				policyResolved,
			})
			for (const tab of tabs)
				expect(tab).toMatchObject(
					policyResolved === true
						? { uiState: "not_applicable", responsible: "none", scope: "experience" }
						: {
								uiState: "not_evaluable",
								responsible: "fastt",
								stateLabel: "Requisitos por definir",
							}
				)
			expect(verificationOperationalSummary(tabs).noProviderAction).toBe(true)
			expect(verificationOperationalSummary(tabs).text).not.toMatch(/\d|en revisión/)
		}
	)
	it("does not claim no provider action when context is missing", () => {
		const tabs = buildTourVerificationPlaybook({
			tabs: ["activity", "safety"],
			hrefFor: (tab) => `?tab=${tab}`,
			identity: "ready",
			registration: null,
			fiscal: "ready",
			payments: "not_started",
			activity: [],
			safety: [],
			contextComplete: false,
			policyResolved: false,
		})
		expect(verificationOperationalSummary(tabs).noProviderAction).toBe(false)
		expect(tabs.every((tab) => tab.responsible === "provider")).toBe(true)
	})
})

describe("experience selection intent", () => {
	it("rejects stale and empty explicit selections even with a single available tour", () => {
		expect(resolveVerificationExperience("foreign", ["mine"])).toBeNull()
		expect(resolveVerificationExperience("", ["mine"])).toBeNull()
	})
	it("requires selection for multiple tours and only defaults an unambiguous absent selection", () => {
		expect(resolveVerificationExperience(null, ["a", "b"])).toBeNull()
		expect(resolveVerificationExperience(null, ["a"])).toBe("a")
		expect(resolveVerificationExperience("b", ["a", "b"])).toBe("b")
		expect(resolveVerificationExperience(null, [])).toBeNull()
	})
})

it("preserves an allowed return while switching business lines and rejects external destinations", () => {
	const url = new URL(
		`${base}?line=tour&tab=activity&experience=a&lodgingTab=fiscal&returnTo=${encodeURIComponent("/product/a/preview?variantId=v&ratePlanId=r")}`
	)
	const navigation = resolveVerificationNavigation({
		url,
		lines: ["tour", "lodging"],
		experienceIds: ["a"],
		fasttCollects: false,
	})
	const switched = new URL(verificationNavigationHref({ url, navigation, line: "lodging" }), base)
	expect(switched.searchParams.get("returnTo")).toBe("/product/a/preview?variantId=v&ratePlanId=r")
	url.searchParams.set("returnTo", "https://malicious.test/")
	expect(copyVerificationNavigationQuery(new URL(base), url).searchParams.has("returnTo")).toBe(
		false
	)
})

describe("legacy verification destinations", () => {
	it.each([
		["tour", "?tab=business", "business"],
		["tour", "?tab=business&type=business_registration", "business"],
		["tour", "#kyc-slot-business_registration", "identity"],
		["lodging", "?type=business_registration", "business"],
		["tour", "?type=tax_document", "fiscal"],
		["tour", "?tab=payments", "identity"],
		["tour", "/payments", "identity"],
		["lodging", "?tab=safety", "identity"],
	])("normalizes %s %s to %s", (line, suffix, tab) => {
		expect(
			resolveVerificationNavigation({
				url: new URL(base + suffix),
				lines: [line as "tour" | "lodging"],
				experienceIds: [],
				fasttCollects: false,
			}).tab
		).toBe(tab)
	})
})

describe("tour document detours", () => {
	const returnTo = "/rates/plans/plan-a?productId=tour-a&variantId=slot-a&ratePlanId=plan-a"
	const source = new URL(
		`${base}/documents?line=tour&tab=identity&experience=tour-a&lodgingTab=fiscal&tourTab=identity&type=insurance&renewDocumentId=doc-a&returnTo=${encodeURIComponent(returnTo)}`
	)
	const navigation = resolveVerificationNavigation({
		url: source,
		lines: ["tour"],
		experienceIds: ["tour-a", "tour-b"],
		fasttCollects: false,
	})
	it("routes evidence by the selected requirement area and preserves renewal and origin", () => {
		const result = new URL(
			tourDocumentWorkspaceHref({
				url: source,
				navigation,
				requirements: [
					{
						layer: "tour",
						documentType: "insurance",
						uploadValue: "insurance",
						presentationArea: "safety",
						scopes: { productIds: ["tour-a"] },
					},
				],
			})!,
			base
		)
		expect(result.pathname).toBe("/product/tour-a/requirements")
		expect(result.hash).toBe("#experience-safety")
		expect(Object.fromEntries(result.searchParams)).toMatchObject({
			returnTo,
			type: "insurance",
			renewDocumentId: "doc-a",
		})
		expect(
			tourDocumentWorkspaceHref({
				url: result,
				navigation: { ...navigation, tab: "safety" },
				requirements: [
					{
						layer: "tour",
						documentType: "insurance",
						uploadValue: "insurance",
						presentationArea: "safety",
						scopes: { productIds: ["tour-a"] },
					},
				],
			})
		).toBe(result.pathname + result.search + result.hash)
	})
	it("does not borrow another experience's safety requirement", () => {
		const result = new URL(
			tourDocumentWorkspaceHref({
				url: source,
				navigation,
				requirements: [
					{
						layer: "tour",
						documentType: "insurance",
						uploadValue: "insurance",
						presentationArea: "safety",
						scopes: { productIds: ["tour-b"] },
					},
				],
			})!,
			base
		)
		expect(result.hash).toBe("#experience-requirements")
	})
	it("retains the independent archive and lodging document route", () => {
		const archive = new URL(source)
		archive.searchParams.delete("type")
		expect(tourDocumentWorkspaceHref({ url: archive, navigation, requirements: [] })).toBeNull()
		expect(
			tourDocumentWorkspaceHref({
				url: source,
				navigation: { ...navigation, line: "lodging" },
				requirements: [],
			})
		).toBeNull()
	})
	it("preserves a safe archive return and rejects an external one", () => {
		expect(
			copyVerificationNavigationQuery(new URL(base), source).searchParams.get("returnTo")
		).toBe(returnTo)
		const unsafe = new URL(source)
		unsafe.searchParams.set("returnTo", "https://evil.test")
		expect(
			copyVerificationNavigationQuery(new URL(base), unsafe).searchParams.has("returnTo")
		).toBe(false)
	})
})

describe("visible evidence return", () => {
	const url = new URL(
		base +
			"?line=tour&experience=p&returnTo=" +
			encodeURIComponent("/rates/plans/a?productId=p&variantId=v&ratePlanId=a")
	)
	const nav = resolveVerificationNavigation({
		url,
		lines: ["tour"],
		experienceIds: ["p", "other"],
		fasttCollects: false,
	})
	it.each(["identity", "fiscal", "payments", "business"] as const)(
		"does not add a return action to %s",
		(tab) => expect(tourEvidenceReturnHref(url, { ...nav, tab })).toBeNull()
	)
	it.each(["activity", "safety"] as const)(
		"returns from %s to the exact originating offer",
		(tab) =>
			expect(tourEvidenceReturnHref(url, { ...nav, tab })).toBe(
				"/rates/plans/a?productId=p&variantId=v&ratePlanId=a"
			)
	)
	it("does not imply that another selected experience belongs to the originating rate", () =>
		expect(
			tourEvidenceReturnHref(url, { ...nav, tab: "activity", experienceId: "other" })
		).toBeNull())
	it("keeps preview returns internal", () => {
		const preview = new URL(url)
		preview.searchParams.set("returnTo", "/product/p/preview")
		expect(tourEvidenceReturnHref(preview, { ...nav, tab: "activity" })).toBeNull()
		expect(
			copyVerificationNavigationQuery(new URL(base), preview).searchParams.get("returnTo")
		).toBe("/product/p/preview")
	})
})
