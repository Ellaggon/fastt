import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import Evidence from "@/components/provider/ProviderPolicyEvidence.astro"
import type { ProviderVerificationWorkspaceModel } from "@/lib/provider-verification-workspace"
import type { ProviderDocumentRecord } from "@/lib/provider-documents"
vi.mock("@/lib/tours/operating-geography", () => ({ readOperatingPlaces: async () => [] }))
beforeEach(() => vi.stubEnv("FASTT_DOCUMENT_PIPELINE_ENABLED", "true"))
afterEach(() => vi.unstubAllEnvs())
const doc: ProviderDocumentRecord = {
	id: "operator-file",
	providerId: "owner",
	definitionVersionId: "operator-v1",
	type: "operating_license",
	typeLabel: "Habilitación turística",
	status: "verified",
	statusLabel: "Verificado",
	tone: "success",
	fileUrl: "private-storage-key",
	fileName: "operador.pdf",
	mimeType: "application/pdf",
	sizeBytes: 1000,
	submissionNotes: null,
	issuer: null,
	issuedAt: null,
	expiresAt: null,
	subjectType: "provider",
	subjectReference: "owner",
	scopes: [
		{
			id: "scope",
			scopeType: "product",
			productId: "tour",
			resourceId: null,
			territoryCode: null,
			territoryLabel: null,
			activityClass: null,
		},
	],
	reviewNotes: "Revisión sintética",
	reviewedAt: null,
	reviewedBy: null,
	createdAt: null,
	updatedAt: null,
}
function model(state: string | null, canManage = true): ProviderVerificationWorkspaceModel {
	return {
		providerId: "owner",
		holderType: "entidad",
		canManageDocuments: canManage,
		documents: [
			{
				...doc,
				status:
					state === "pending_review" ? "pending" : state === "rejected" ? "rejected" : "verified",
				expiresAt: state === "expired" ? new Date("2020-01-01") : null,
			},
			{ ...doc, id: "old", status: "superseded", fileName: "anterior.pdf" },
		],
		tourResources: [],
		tourProducts: [{ id: "tour", name: "Paseo" }],
		documentDefinitions: [
			{
				id: "operator-v1",
				key: "bo.tour.operator_authorization",
				family: "tourism",
				label: "Habilitación turística del operador",
			},
		],
		policyDiagnosis: {
			policyStatus: "supported",
			blockers: state
				? [{ id: "requirement_operator", policyVersionId: "policy", evidenceState: state }]
				: [],
			applicableRequirements: [
				{
					key: "operator",
					policyVersionId: "policy",
					condition: { evidenceScope: "operation", evidenceSubjectSelector: "operator" },
					documentAcceptance: {
						version: 1,
						alternatives: [{ id: "primary", allOf: [{ definitionVersionId: "operator-v1" }] }],
					},
				},
			],
		},
	} as unknown as ProviderVerificationWorkspaceModel
}
const request = new Request(
	"http://localhost:4321/product/tour/verification?requirement=operator&policyVersion=policy&returnTo=%2Fproduct%2Ftour%2Frequirements"
)
it.each([null, "pending_review", "rejected", "expired"])(
	"keeps consultation available in the summary for %s without embedding forms or files",
	async (state) => {
		const html = await (
			await AstroContainer.create()
		).renderToString(Evidence, {
			request,
			props: { model: model(state), productId: "tour", summary: true },
		})
		expect(html).toContain("Consultar")
		expect(html).toContain("/product/tour/verification?")
		expect(html).toContain("requirement=operator")
		expect(html).not.toContain("<form")
		expect(html).not.toContain("operador.pdf")
		expect(html).not.toContain("Opción 1")
	}
)
it.each([null, "pending_review", "rejected", "expired"])(
	"shows files and history even when the requirement cannot upload: %s",
	async (state) => {
		const html = await (
			await AstroContainer.create()
		).renderToString(Evidence, {
			request,
			props: {
				model: model(state),
				productId: "tour",
				selection: { key: "operator", policyVersionId: "policy" },
			},
		})
		expect(html).toContain("operador.pdf")
		expect(html.includes("Falta confirmar el vencimiento")).toBe(state === null)
		expect(html).toContain("Versiones anteriores (1)")
		expect(html).toContain("Abrir archivo seguro")
		expect(html).toContain("/api/provider/settings/documents/preview?documentId=operator-file")
		expect(html).not.toContain("private-storage-key")
		if (state === "pending_review") expect(html).not.toContain("data-optional-upload-form")
		if (state === "rejected") expect(html).toContain("Motivo del rechazo")
		if (state === "expired") expect(html).toContain("Requiere renovación")
	}
)
it("keeps document access and upload restricted by existing permissions", async () => {
	const html = await (
		await AstroContainer.create()
	).renderToString(Evidence, {
		request,
		props: {
			model: model("rejected", false),
			productId: "tour",
			selection: { key: "operator", policyVersionId: "policy" },
		},
	})
	expect(html).not.toContain("/api/provider/settings/documents/preview")
	expect(html).not.toContain("<form")
	expect(html).toContain("Tu rol")
})
it("does not include a different experience's file in this detail", async () => {
	const data = model(null)
	data.documents.push({
		...doc,
		id: "other-tour",
		fileName: "otra-experiencia.pdf",
		scopes: [{ ...doc.scopes[0], productId: "other" }],
	})
	const html = await (
		await AstroContainer.create()
	).renderToString(Evidence, {
		request,
		props: {
			model: data,
			productId: "tour",
			selection: { key: "operator", policyVersionId: "policy" },
		},
	})
	expect(html).not.toContain("otra-experiencia.pdf")
})
it.each([
	["bo.tour.operator_authorization", "El documento vence hoy."],
	["cl.tour.operator_authorization", null],
])("uses the appropriate civil day for %s", async (key, beforeMidnight) => {
	vi.useFakeTimers({ toFake: ["Date"] })
	try {
		const sample = model(null)
		sample.documents[0]!.expiresAt = new Date("2026-12-31")
		sample.documentDefinitions = [
			{ id: "operator-v1", key, family: "tourism", label: "Habilitación turística del operador" },
		]
		const container = await AstroContainer.create()
		for (const [instant, label] of [
			["2027-01-01T03:59Z", beforeMidnight],
			["2027-01-01T04:00Z", beforeMidnight ? "El documento venció." : null],
		] as const) {
			vi.setSystemTime(new Date(instant))
			const html = await container.renderToString(Evidence, {
				request,
				props: {
					model: sample,
					productId: "tour",
					selection: { key: "operator", policyVersionId: "policy" },
				},
			})
			if (label) expect(html).toContain(label)
			else expect(html).not.toMatch(/El documento (vence|venció)/)
		}
	} finally {
		vi.useRealTimers()
	}
})
