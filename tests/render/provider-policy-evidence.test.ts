import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Evidence from "@/components/provider/ProviderPolicyEvidence.astro"
import type { ProviderVerificationWorkspaceModel } from "@/lib/provider-verification-workspace"
vi.mock("@/lib/tours/operating-geography", () => ({ readOperatingPlaces: async () => [] }))
beforeEach(() => vi.stubEnv("FASTT_DOCUMENT_PIPELINE_ENABLED", "true"))
afterEach(() => vi.unstubAllEnvs())
function model(state: "missing" | "pending_review" | null) {
	return {
		canManageDocuments: true,
		documents: [],
		tourResources: [],
		tourProducts: [{ id: "tour-a", name: "Experiencia" }],
		documentDefinitions: [
			{ id: "identity-v1", family: "government_id", label: "Identidad admitida" },
		],
		policyDiagnosis: {
			policyStatus: "supported",
			blockers: state
				? [{ id: "requirement_identity", policyVersionId: "policy-a", evidenceState: state }]
				: [],
			applicableRequirements: [
				{
					key: "identity",
					policyVersionId: "policy-a",
					blockingAction: "Acredita al titular.",
					condition: { evidenceSubjectSelector: "holder" },
					documentAcceptance: {
						version: 1,
						alternatives: [{ id: "first", allOf: [{ definitionVersionId: "identity-v1" }] }],
					},
				},
			],
		},
	} as unknown as ProviderVerificationWorkspaceModel
}
describe("provider versioned evidence", () => {
	it.each(["missing", "pending_review", null] as const)(
		"keeps shared business evidence read-only for %s",
		async (state) => {
			const data = model(state)
			data.holderType = "entidad"
			data.documentDefinitions = [
				{
					id: "identity-v1",
					key: "bo.holder.entity_existence",
					family: "identity",
					label: "Existencia de la entidad titular",
				},
			]
			data.policyDiagnosis!.applicableRequirements![0].condition = {
				evidenceScope: "provider",
				evidenceSubjectSelector: "holder",
			}
			const html = await (
				await AstroContainer.create()
			).renderToString(Evidence, {
				request: new Request(
					"http://localhost:4321/product/tour-a/requirements?returnTo=%2Fproduct%2Ftour-a%2Fpreview%3FvariantId%3Doption"
				),
				props: { model: data, productId: "tour-a" },
			})
			expect(html).toContain("data-business-evidence-summary")
			expect(html).toContain("Existencia de la entidad titular")
			expect(html).toContain("tab=business")
			expect(html).toContain("returnTo=")
			expect(html).toContain(state === "missing" ? "Resolver en el negocio" : "Consultar")
			expect(html).not.toContain("<form")
			expect(html).not.toContain("Respaldos de la experiencia")
		}
	)
	it("does not offer a guessed upload for an unresolved provider-wide definition", async () => {
		const data = model("missing")
		data.policyDiagnosis!.applicableRequirements![0].condition = {
			evidenceScope: "provider",
			evidenceSubjectSelector: "holder",
		}
		const html = await (
			await AstroContainer.create()
		).renderToString(Evidence, { props: { model: data, productId: "tour-a" } })
		expect(html).toContain("Fastt debe revisar la definición")
		expect(html).not.toContain("data-optional-upload-form")
	})
	it.each([
		["bo.tour.guide_credential", "operational_resources", "guide_credential"],
		["bo.tour.route_applicability_review", "regulated_place", "route_review"],
		["bo.tour.operational_safety", "platform_standards", "safety_protocol"],
		["bo.tour.liability_insurance", "platform_standards", "insurance"],
	])("connects upload for %s to its exact policy and definition", async (key, family, type) => {
		const data = model("missing")
		data.documentDefinitions = [
			{ id: "identity-v1", key, family, label: "Respaldo operativo requerido" },
		] as ProviderVerificationWorkspaceModel["documentDefinitions"]
		data.tourResources = [
			{ id: "guide-a", type: "guide", name: "Guía de prueba" },
		] as ProviderVerificationWorkspaceModel["tourResources"]
		const html = await (
			await AstroContainer.create()
		).renderToString(Evidence, { props: { model: data, productId: "tour-a" } })
		expect(html).toContain("data-optional-upload-form")
		expect(html).toContain(`name="type" value="${type}"`)
		expect(html).toContain('name="policyVersionId" value="policy-a"')
		expect(html).toContain('name="definitionVersionId"')
		expect(html).toContain('value="identity-v1"')
	})
	it("names distinct entity requirements instead of repeating the transport file type", async () => {
		const data = model(null)
		data.documentDefinitions = [
			{
				id: "existence-v1",
				key: "bo.holder.entity_existence",
				family: "identity",
				label: "Existencia de la entidad titular",
			},
			{
				id: "representation-v1",
				key: "bo.holder.entity_representation",
				family: "identity",
				label: "Representación vigente de la entidad",
			},
		] as ProviderVerificationWorkspaceModel["documentDefinitions"]
		const template = data.policyDiagnosis!.applicableRequirements![0]
		data.policyDiagnosis!.applicableRequirements = ["existence", "representation"].map((key) => ({
			...template,
			key,
			documentAcceptance: {
				version: 1,
				alternatives: [{ id: key, allOf: [{ definitionVersionId: `${key}-v1` }] }],
			},
		}))
		const html = await (
			await AstroContainer.create()
		).renderToString(Evidence, { props: { model: data, productId: "tour-a" } })
		const headings = [...html.matchAll(/<h4\b[^>]*>(.*?)<\/h4>/gs)].map((match) => match[1].trim())
		expect(headings).toEqual([
			"Existencia de la entidad titular",
			"Representación vigente de la entidad",
		])
		expect(headings).not.toContain("Registro mercantil")
	})
	it("offers upload tied to an exact policy and shows admitted documents", async () => {
		const html = await (
			await AstroContainer.create()
		).renderToString(Evidence, { props: { model: model("missing"), productId: "tour-a" } })
		expect(html).toContain("Identidad admitida")
		expect(html).toContain('name="policyRequirementKey" value="identity"')
		expect(html).toContain('name="policyVersionId" value="policy-a"')
		expect(html).toContain('name="definitionVersionId"')
	})
	it.each(["pending_review", null] as const)("does not request re-upload for %s", async (state) => {
		const html = await (
			await AstroContainer.create()
		).renderToString(Evidence, { props: { model: model(state), productId: "tour-a" } })
		expect(html).not.toContain("data-optional-upload-form")
		expect(html).toContain(state ? "En revisión" : "Documentación vigente")
	})
})
