import { describe, expect, it } from "vitest"
import {
	classifyProviderEvidence,
	policyEvidencePlacement,
	definitionAccountArea,
	presentEvidenceReview,
	type EvidenceDefinition,
} from "@/lib/documents/evidence-classification"
import type { ProviderDocumentRecord } from "@/lib/provider-documents"

const definitions = [
	["bo.holder.personal_identity", "identity", "government_id", "identity"],
	["bo.holder.entity_existence", "identity", "business_registration", "business"],
	["bo.holder.entity_representation", "identity", "business_registration", "business"],
	["bo.holder.tax_registration", "fiscal", "tax_document", "fiscal"],
	["bo.tour.operator_authorization", "tourism", "operating_license", null],
	["bo.tour.guide_credential", "operational_resources", "guide_credential", null],
	["bo.tour.route_applicability_review", "regulated_place", "route_review", null],
	["bo.tour.operational_safety", "platform_standards", "safety_protocol", null],
	["bo.tour.liability_insurance", "platform_standards", "insurance", null],
] as const
const definition = (
	key = "bo.holder.entity_existence",
	family = "identity"
): EvidenceDefinition => ({
	id: key + ".v1",
	key,
	family,
	label: "Nombre exacto de la definición",
	capture: {
		version: 1,
		issuer: "optional",
		issuedAt: "optional",
		expiresAt: "optional",
		allowedSubjectTypes: ["provider", "legal_entity", "person", "resource"],
		issuerCountries: [],
		requiredScopes: [],
	},
})
const doc = (overrides: Partial<ProviderDocumentRecord> = {}): ProviderDocumentRecord => ({
	id: "d",
	providerId: "p",
	type: "business_registration",
	typeLabel: "Registro mercantil",
	definitionVersionId: "bo.holder.entity_existence.v1",
	definition: definition(),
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
	subjectType: "legal_entity",
	subjectReference: "p",
	scopes: [],
	reviewNotes: null,
	reviewedAt: null,
	reviewedBy: null,
	createdAt: null,
	updatedAt: null,
	...overrides,
})

describe("shared evidence classification", () => {
	it("routes shared holder requirements to the business, not the tour uploader", () => {
		const requirement: Parameters<typeof policyEvidencePlacement>[0] = {
			condition: { evidenceScope: "provider", evidenceSubjectSelector: "holder" },
			documentAcceptance: {
				version: 1,
				alternatives: [
					{ id: "a", allOf: [{ definitionVersionId: "bo.holder.entity_existence.v1" }] },
				],
			},
		}
		expect(policyEvidencePlacement(requirement, [definition()], "entidad")).toEqual({
			group: "business",
			area: "business",
		})
		expect(
			policyEvidencePlacement(
				{
					...requirement,
					condition: { evidenceScope: "operation", evidenceSubjectSelector: "operator" },
				},
				[definition()],
				"entidad"
			)
		).toEqual({ group: "experience", area: null })
		expect(policyEvidencePlacement(requirement, [], "entidad")).toEqual({
			group: "unclassified",
			area: null,
		})
	})
	it.each(definitions)("classifies the exact definition %s", (key, family, type, area) => {
		const result = classifyProviderEvidence(
			doc({ type, definitionVersionId: key + ".v1", definition: definition(key, family) })
		)
		expect(result).toMatchObject({
			group: area ? "business" : "experience",
			area,
			basis: "definition",
			label: "Nombre exacto de la definición",
		})
		expect(definitionAccountArea({ key, family }, "entidad")).toBe(area)
	})
	it("does not collapse existence and representation into the same display label", () => {
		const existence = definition()
		const representation = {
			...definition("bo.holder.entity_representation"),
			label: "Representación",
		}
		expect(classifyProviderEvidence(doc()).label).not.toBe(
			classifyProviderEvidence(
				doc({ definitionVersionId: representation.id, definition: representation })
			).label
		)
		expect(existence.id).not.toBe(representation.id)
	})
	it.each([
		{ definition: null },
		{ definition: { ...definition(), id: "other-version" } },
		{ definition: { ...definition(), family: "tourism" } },
		{ definition: { ...definition(), capture: {} } },
		{ subjectType: "resource", subjectReference: "guide" },
		{ subjectReference: "another-provider" },
		{ type: "insurance" },
	] satisfies Partial<ProviderDocumentRecord>[])(
		"keeps inconsistent evidence unresolved: %j",
		(overrides) => {
			expect(classifyProviderEvidence(doc(overrides))).toMatchObject({
				group: "unclassified",
				area: null,
			})
		}
	)
	it("never falls back to a generic type when the definition is missing", () => {
		expect(classifyProviderEvidence(doc({ definition: null })).reason).toBe(
			"definition_unavailable"
		)
	})
	it("preserves unversioned account files but does not treat contextual files as account evidence", () => {
		const legacy = doc({ definition: null, definitionVersionId: null })
		expect(classifyProviderEvidence(legacy)).toMatchObject({ group: "business", basis: "legacy" })
		expect(
			classifyProviderEvidence({
				...legacy,
				scopes: [
					{
						id: "s",
						scopeType: "product",
						productId: "tour",
						resourceId: null,
						territoryCode: null,
						territoryLabel: null,
						activityClass: null,
					},
				],
			})
		).toMatchObject({ group: "experience", basis: "scope" })
	})
	it("keeps unidentified antecedents out of both verified groups", () => {
		expect(
			classifyProviderEvidence(
				doc({ definition: null, definitionVersionId: null, type: "address_proof" })
			)
		).toMatchObject({ group: "unclassified", basis: "unresolved" })
	})
	it("classification does not change with approval, expiry or replacement and never mutates evidence", () => {
		const original = doc()
		const before = structuredClone(original)
		for (const status of ["pending", "verified", "rejected", "superseded"] as const) {
			const variant = { ...original, status, expiresAt: new Date("2020-01-01") }
			expect(classifyProviderEvidence(variant)).toEqual(classifyProviderEvidence(original))
		}
		expect(original).toEqual(before)
	})
	it("separates review validity from approval and applicability", () => {
		const expired = doc({ expiresAt: new Date("2026-01-01") })
		expect(presentEvidenceReview(expired, new Date("2026-12-02"))).toMatchObject({
			state: "expired",
			label: "Vencido",
			tone: "error",
		})
		expect(expired.status).toBe("verified")
		expect(presentEvidenceReview({ ...expired, status: "superseded" })).toMatchObject({
			state: "superseded",
			label: "Reemplazado",
		})
	})
})
