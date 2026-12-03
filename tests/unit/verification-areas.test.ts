import { expect, it } from "vitest"
import {
	areaDocumentGroups,
	caseVerificationArea,
	verificationAreas,
	experienceDocumentGroups,
	missingAreaRequirements,
	documentCaseLabel,
} from "@/lib/verification/areas"
import type { ProviderVerificationWorkspaceModel } from "@/lib/provider-verification-workspace"
import type { ProviderDocumentRecord } from "@/lib/provider-documents"
const model = {
	navigation: { tabs: ["identity", "business", "fiscal"] },
	tourPlaybook: [
		{
			id: "identity",
			uiState: "requires_changes",
			stateLabel: "Requiere cambios",
			reason: "Corregir",
		},
	],
	trustLinks: [],
	kycSlots: [{ type: "government_id", documentId: "new" }],
} as unknown as ProviderVerificationWorkspaceModel
const identityDefinition = (id: string) => ({
	id,
	key: "bo.holder.personal_identity",
	label: "Documento de identidad",
	family: "identity",
	capture: {
		version: 1,
		issuer: "optional",
		issuedAt: "optional",
		expiresAt: "optional",
		allowedSubjectTypes: ["provider"],
		issuerCountries: [],
		requiredScopes: [],
	},
})
const baseDocument: ProviderDocumentRecord = {
	id: "base",
	providerId: "p",
	type: "government_id",
	typeLabel: "Identidad",
	status: "verified",
	statusLabel: "Verificado",
	tone: "success",
	fileUrl: null,
	fileName: null,
	mimeType: null,
	sizeBytes: null,
	submissionNotes: null,
	issuer: null,
	issuedAt: null,
	expiresAt: null,
	subjectType: "provider",
	subjectReference: null,
	scopes: [],
	reviewNotes: null,
	reviewedAt: null,
	reviewedBy: null,
	createdAt: null,
	updatedAt: null,
}
const documents: ProviderDocumentRecord[] = [
	{
		...baseDocument,
		id: "new",
		type: "government_id",
		status: "rejected",
		definitionVersionId: "v2",
		definition: identityDefinition("v2"),
		subjectType: "provider",
		providerId: "p",
		scopes: [],
	},
	{
		...baseDocument,
		id: "old",
		type: "government_id",
		status: "superseded",
		definitionVersionId: "v1",
		definition: identityDefinition("v1"),
		subjectType: "provider",
		providerId: "p",
		scopes: [],
	},
	{ ...baseDocument, id: "company", type: "business_registration", status: "verified" },
]
it("uses the provider areas and exact readiness rather than operational case domains", () => {
	const areas = verificationAreas(model)
	expect(areas.map((area) => area.label)).toEqual(["Identidad", "Negocio", "Datos fiscales"])
	expect(areas[0].stateLabel).toBe("Requiere cambios")
})
it("names document cases from the same definition as the evidence row", () => {
	expect(documentCaseLabel({ sourceType: "ProviderDocument", sourceRef: "new" }, documents)).toBe(
		"Documento de identidad"
	)
	expect(
		documentCaseLabel({ sourceType: "ProviderVerification", sourceRef: "new" }, documents)
	).toBeNull()
	expect(
		documentCaseLabel({ sourceType: "ProviderDocument", sourceRef: "unknown" }, documents)
	).toBeNull()
})
it("keeps operational scopes and subjects separate and folds only explicitly replaced files", () => {
	const operational = {
		...baseDocument,
		id: "guide",
		type: "guide_credential" as const,
		subjectType: "person" as const,
		subjectReference: "guide-a",
	}
	const another = {
		...operational,
		id: "another",
		subjectReference: "guide-b",
		status: "rejected" as const,
	}
	const expired = { ...operational, id: "expired", expiresAt: new Date("2025-01-01") }
	const old = { ...operational, id: "old-guide", status: "superseded" as const }
	const unresolved = { ...operational, id: "unknown", definitionVersionId: "missing-definition" }
	const result = experienceDocumentGroups([
		...documents,
		operational,
		another,
		expired,
		old,
		unresolved,
	])
	expect(result.current.map((doc) => doc.id)).toEqual(["guide", "another", "expired"])
	expect(result.history.map((doc) => doc.id)).toEqual(["old-guide"])
	expect(old.status).toBe("superseded")
})
it("shows missing requirements with their evaluated state rather than inventing documents", () => {
	const required = {
		...model,
		accountPolicyEvidence: {
			items: [
				{ key: "existence", area: "business", documents: [], stateLabel: "Falta respaldo" },
				{
					key: "identity",
					area: "identity",
					documents: [documents[0]],
					stateLabel: "Requiere cambios",
				},
			],
		},
	} as unknown as ProviderVerificationWorkspaceModel
	expect(missingAreaRequirements([], "business", required)).toMatchObject([
		{ key: "existence", stateLabel: "Falta respaldo" },
	])
	expect(missingAreaRequirements([documents[0]], "identity", required)).toEqual([])
	expect(missingAreaRequirements([], "fiscal", required)).toEqual([])
})
it("separates identity history across document definition versions and excludes business files", () => {
	const group = areaDocumentGroups(documents, "identity", model)
	expect(group.current.map((doc) => doc.id)).toEqual(["new"])
	expect(group.history.map((doc) => doc.id)).toEqual(["old"])
	expect(areaDocumentGroups(documents, "business", model).current.map((doc) => doc.id)).toEqual([
		"company",
	])
})
it("maps document cases to their functional area without rewriting persisted domains", () => {
	expect(
		caseVerificationArea(
			{ domain: "documents", sourceType: "ProviderDocument", sourceRef: "company" },
			documents
		)
	).toBe("business")
	expect(
		caseVerificationArea(
			{ domain: "documents", sourceType: "ProviderDocument", sourceRef: "new" },
			documents
		)
	).toBe("identity")
	expect(
		caseVerificationArea(
			{ domain: "documents", sourceType: "ProviderDocument", sourceRef: "unavailable" },
			documents
		)
	).toBeNull()
})

it("keeps existence and representation current despite sharing the same file type", () => {
	const existence = {
		id: "existence",
		type: "business_registration",
		status: "verified",
		typeLabel: "Registro mercantil",
	} as ProviderDocumentRecord
	const representation = { ...existence, id: "representation" }
	const legacy = { ...existence, id: "legacy" }
	const policyModel = {
		...model,
		kycSlots: [{ type: "business_registration", documentId: "representation" }],
		accountPolicyEvidence: {
			items: [
				{
					key: "existence",
					policyVersionId: "policy",
					area: "business",
					label: "Existencia de la entidad titular",
					documents: [existence],
				},
				{
					key: "representation",
					policyVersionId: "policy",
					area: "business",
					label: "Representación vigente de la entidad",
					documents: [representation],
				},
			],
		},
	} as unknown as ProviderVerificationWorkspaceModel
	const result = areaDocumentGroups([representation, existence, legacy], "business", policyModel)
	expect(result.current.map((doc) => doc.id)).toEqual(["representation", "existence"])
	expect(result.current.map((doc) => doc.typeLabel)).toEqual([
		"Representación vigente de la entidad",
		"Existencia de la entidad titular",
	])
	expect(result.history.map((doc) => doc.id)).toEqual(["legacy"])
	expect(existence.typeLabel).toBe("Registro mercantil")
})

it("keeps the verified predecessor visible alongside a pending or rejected exact-definition renewal", () => {
	const previous = { ...documents[0], id: "previous", status: "verified" as const }
	for (const status of ["pending", "rejected"] as const) {
		const next = { ...previous, id: "next", status, replacesDocumentId: previous.id }
		const result = areaDocumentGroups([next, previous], "identity", { ...model, kycSlots: [] })
		expect(result.current.map((doc) => doc.id)).toEqual(["next", "previous"])
		expect(result.history).toEqual([])
	}
	const replaced = areaDocumentGroups(
		[
			{ ...previous, id: "next" },
			{ ...previous, status: "superseded" },
		],
		"identity",
		{ ...model, kycSlots: [] }
	)
	expect(replaced.current.map((doc) => doc.id)).toEqual(["next"])
	expect(replaced.history.map((doc) => doc.id)).toEqual(["previous"])
})
