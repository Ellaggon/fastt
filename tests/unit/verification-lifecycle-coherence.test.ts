import { describe, expect, it } from "vitest"
import {
	evaluateCommercialPolicy,
	type CommercialEvidence,
	type CommercialPolicyContext,
	type CommercialPolicyVersion,
} from "@/lib/commercial-policy/evaluate"
import { presentPolicyEvidence } from "@/lib/commercial-policy/evidence-presentation"
import { projectAuthorizationDecisions } from "@/lib/tours/tourPublicationDecisions"
import {
	classifyProviderEvidence,
	presentEvidenceReview,
} from "@/lib/documents/evidence-classification"
import { experienceDocumentGroups } from "@/lib/verification/areas"
import type { ProviderDocumentRecord } from "@/lib/provider-documents"

const now = new Date("2026-12-02T12:00:00Z")
const context: CommercialPolicyContext = {
	providerId: "provider",
	holderType: "entidad",
	holderCountry: "BO",
	taxCountry: "BO",
	payoutCountry: "BO",
	productCountry: "BO",
	productId: "tour",
	vertical: "tour",
	collectionModel: "property_collect",
	operatingRole: "operator",
	jurisdictionCode: "BO-LP",
	activityClasses: ["urban_cultural"],
	subjectReferences: ["provider", "guide-a", "operator-a"],
	evidenceSubjects: { holder: ["provider"], guides: ["guide-a"], operator: ["operator-a"] },
	operation: {
		version: 2,
		executionMode: "external",
		operatorResourceId: "operator-a",
		guidingService: true,
		characteristics: ["urban_cultural"],
		waterActivity: false,
		airActivity: false,
		foodHandling: "none",
		transportServices: [],
		resourceIds: ["guide-a"],
	},
}
function rule(key: string, selector: "holder" | "guides" | "operator") {
	return {
		key,
		required: true,
		capabilities: ["publish", "booking"] as const,
		acceptedEvidence: [],
		blockingAction: `Revisar ${key}`,
		reviewOwner: "operations",
		sourceKind: "fastt_policy" as const,
		sourceReference: "synthetic-test",
		sourceCheckedAt: new Date("2026-01-01"),
		condition: {
			evidenceScope: selector === "holder" ? ("provider" as const) : ("operation" as const),
			evidenceSubjectSelector: selector,
		},
		documentAcceptance: {
			version: 1 as const,
			alternatives: [{ id: "standard", allOf: [{ definitionVersionId: key }] }],
		},
	}
}
const rules = [rule("holder", "holder"), rule("guide", "guides"), rule("operator", "operator")]
const versions: CommercialPolicyVersion[] = (["holder", "tax", "product"] as const).map(
	(jurisdictionRole) => ({
		id: jurisdictionRole,
		jurisdictionRole,
		country: "BO",
		holderType: "entidad",
		vertical: "tour",
		collectionModel: "property_collect",
		status: "published",
		effectiveFrom: new Date("2026-01-01"),
		effectiveTo: null,
		approvedBy: "reviewer",
		approvedAt: new Date("2026-01-01"),
		approvalReference: "synthetic",
		context: {
			operatingRoles: ["operator"],
			jurisdictionCodes: ["BO-LP"],
			activityClasses: ["urban_cultural"],
		},
		signatures: (["policy", "finance", "tour_operations"] as const).map((approvalArea) => ({
			approvalArea,
			approverUserId: approvalArea,
			approvalReference: "synthetic",
			approvedAt: new Date("2026-01-01"),
		})),
		requirements: (jurisdictionRole === "product" ? rules.slice(1) : rules.slice(0, 1)).map(
			(item) => ({
				...item,
				key: jurisdictionRole === "tax" ? "fiscal" : item.key,
				capabilities: [...item.capabilities],
			})
		),
	})
)
const documents: CommercialEvidence[] = [
	{
		id: "holder-file",
		type: "business_registration",
		definitionVersionId: "holder",
		status: "verified",
		subjectType: "legal_entity",
		subjectReference: "provider",
		scopes: [],
	},
	{
		id: "guide-file",
		type: "guide_credential",
		definitionVersionId: "guide",
		status: "verified",
		subjectType: "person",
		subjectReference: "guide-a",
		scopes: [{ scopeType: "product", productId: "tour" }],
	},
	{
		id: "operator-file",
		type: "operating_license",
		definitionVersionId: "operator",
		status: "verified",
		subjectType: "third_party",
		subjectReference: "operator-a",
		scopes: [{ scopeType: "product", productId: "tour" }],
	},
]
function run(evidence = documents, current = context) {
	const diagnosis = evaluateCommercialPolicy({ context: current, versions, evidence, now })
	const views = presentPolicyEvidence(diagnosis, [], true)
	const decisions = projectAuthorizationDecisions({
		productId: "tour",
		policy: diagnosis,
		verification: {
			ready: diagnosis.capabilities.publish,
			businessReady: views.find((view) => view.key === "holder")?.state === "verified",
			labels: [],
		},
		agreement: { state: "active", hasProposal: true },
	})
	return { diagnosis, views, decisions }
}

describe("document lifecycle coherence across evaluator, provider, publication and admin", () => {
	it("starts with three independent approved requirements", () => {
		const result = run()
		expect(result.diagnosis.blockers).toEqual([])
		expect(result.diagnosis.capabilities.publish).toBe(true)
		expect(result.views.every((view) => view.state === "verified")).toBe(true)
		expect(result.decisions.every((decision) => decision.tone === "success")).toBe(true)
	})
	it.each(["pending", "rejected", "expired", "superseded"] as const)(
		"does not approve an operator file in state %s by inheritance",
		(state) => {
			const evidence = documents.map((doc) =>
				doc.id !== "operator-file"
					? doc
					: {
							...doc,
							status: state === "expired" ? ("verified" as const) : state,
							expiresAt: state === "expired" ? new Date("2026-12-01") : null,
						}
			)
			const result = run(evidence)
			expect(result.diagnosis.capabilities.publish).toBe(false)
			expect(result.views.find((view) => view.key === "operator")?.state).toBe(
				state === "pending" ? "pending_review" : state === "superseded" ? "missing" : state
			)
			expect(
				result.views
					.filter((view) => view.key !== "operator")
					.every((view) => view.state === "verified")
			).toBe(true)
			expect(result.decisions[1].status).toBe(
				state === "pending" ? "En revisión" : "Requiere información"
			)
		}
	)
	it.each(["guides", "operator"] as const)(
		"changing %s cannot inherit the old subject's rejected or expired evidence",
		(selector) => {
			const changed = {
				...context,
				operation: {
					...context.operation!,
					...(selector === "operator"
						? { operatorResourceId: "new-subject" }
						: { resourceIds: ["new-subject"] }),
				},
				subjectReferences: [...context.subjectReferences!, "new-subject"],
				evidenceSubjects: { ...context.evidenceSubjects, [selector]: ["new-subject"] },
			}
			for (const status of ["verified", "pending", "rejected", "expired"] as const) {
				const evidence = documents.map((doc) =>
					doc.definitionVersionId !== (selector === "guides" ? "guide" : "operator")
						? doc
						: {
								...doc,
								status: status === "expired" ? ("verified" as const) : status,
								expiresAt: status === "expired" ? new Date("2026-12-01") : null,
							}
				)
				const result = run(evidence, changed)
				expect(
					result.views.find((view) => view.key === (selector === "guides" ? "guide" : "operator"))
						?.state
				).toBe("missing")
				expect(result.diagnosis.capabilities.publish).toBe(false)
				expect(result.views.find((view) => view.key === "holder")?.state).toBe("verified")
			}
			const newDocument = {
				...documents[selector === "guides" ? 1 : 2],
				id: "new-evidence",
				subjectReference: "new-subject",
			}
			expect(run([...documents, newDocument], changed).diagnosis.capabilities.publish).toBe(true)
		}
	)
	it("requires each guide independently and blocks a new guide while another remains verified", () => {
		const changed = {
			...context,
			subjectReferences: [...context.subjectReferences!, "guide-b"],
			evidenceSubjects: { ...context.evidenceSubjects, guides: ["guide-a", "guide-b"] },
		}
		expect(run(documents, changed).views.find((view) => view.key === "guide")?.state).toBe(
			"missing"
		)
		const second = { ...documents[1], id: "second-guide", subjectReference: "guide-b" }
		expect(run([...documents, second], changed).diagnosis.capabilities.publish).toBe(true)
		expect(
			run([...documents, { ...second, status: "pending" }], changed).views.find(
				(view) => view.key === "guide"
			)?.state
		).toBe("pending_review")
	})
	it("does not diagnose the expiry of another tour as a renewal for this one", () => {
		const other = documents.map((doc) =>
			doc.id === "operator-file"
				? {
						...doc,
						expiresAt: new Date("2026-12-01"),
						scopes: [{ scopeType: "product" as const, productId: "other-tour" }],
					}
				: doc
		)
		expect(run(other).views.find((view) => view.key === "operator")?.state).toBe("missing")
	})
	it("retains a valid predecessor until explicit replacement and never resurrects it after rejection", () => {
		const successor = { ...documents[1], id: "renewal", status: "pending" as const }
		expect(run([successor, ...documents]).diagnosis.capabilities.publish).toBe(true)
		expect(
			run([{ ...successor, status: "rejected" }, ...documents]).diagnosis.capabilities.publish
		).toBe(true)
		const replaced = documents.map((doc) =>
			doc.id === "guide-file" ? { ...doc, status: "superseded" as const } : doc
		)
		expect(
			run([{ ...successor, status: "verified" }, ...replaced]).diagnosis.capabilities.publish
		).toBe(true)
		expect(
			run([{ ...successor, status: "rejected" }, ...replaced]).diagnosis.capabilities.publish
		).toBe(false)
	})
	it("keeps classification independent of review state and expiry at a fixed clock", () => {
		const doc = {
			...documents[1],
			typeLabel: "Credencial",
			providerId: "provider",
			definitionVersionId: null,
			scopes: [],
		} as unknown as ProviderDocumentRecord
		for (const status of ["verified", "pending", "rejected", "superseded"] as const) {
			const version = { ...doc, status }
			expect(classifyProviderEvidence(version).group).toBe("experience")
			expect(
				experienceDocumentGroups([version])[status === "superseded" ? "history" : "current"]
			).toHaveLength(1)
		}
		expect(presentEvidenceReview({ ...doc, expiresAt: new Date("2026-12-02") }, now).state).toBe(
			"verified"
		)
		expect(presentEvidenceReview({ ...doc, expiresAt: new Date("2026-12-01") }, now).state).toBe(
			"expired"
		)
	})
})
