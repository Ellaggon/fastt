import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Evidence from "@/components/provider/ProviderVerificationOptionals.astro"
beforeEach(() => vi.stubEnv("FASTT_DOCUMENT_PIPELINE_ENABLED", "true"))
afterEach(() => vi.unstubAllEnvs())

it("shows unavailability instead of accepting uploads when disabled", async () => {
	vi.stubEnv("FASTT_DOCUMENT_PIPELINE_ENABLED", "false")
	const html = await render("operating_license::tour.guide_credential")
	expect(html).toContain("recepción de documentos está temporalmente deshabilitada")
	expect(html).not.toContain("data-optional-upload-form")
})

it.each([true, false])("shows advance reminders while upload activation is %s", async (enabled) => {
	vi.stubEnv("FASTT_DOCUMENT_PIPELINE_ENABLED", String(enabled))
	const container = await AstroContainer.create()
	const html = await container.renderToString(Evidence, {
		props: {
			surface: "tour-activity",
			canManageDocuments: true,
			scopeProductId: "tour-a",
			renewalDocumentId: "renew-soon",
			defaultUploadType: "operating_license::tour.guide_credential",
			documentTypes: [{ value: "operating_license::tour.guide_credential", label: "Credencial" }],
			requirementStates: { "tour.guide_credential": "ready" },
			documents: [
				{
					id: "renew-soon",
					type: "operating_license",
					typeLabel: "Credencial",
					status: "verified",
					expiresAt: new Date(Date.now() + 15 * 86_400_000),
					subjectType: "person",
					subjectReference: "guide-a",
					scopes: [{ scopeType: "product", productId: "tour-a" }],
				},
			],
			guideResources: [{ id: "guide-a", name: "Guia sintetico" }],
		},
	})
	expect(html).toContain("Documentos próximos a vencer")
	expect(html).toContain("Renovar esta evidencia")
	if (enabled) {
		expect(html).toContain('name="replacesDocumentId" value="renew-soon"')
		expect(html).toContain("data-optional-upload-form")
	} else {
		expect(html).not.toContain("data-optional-upload-form")
	}
})

async function render(
	value: string,
	surface: "archive" | "tour-activity" | "tour-safety" = "tour-activity"
) {
	const container = await AstroContainer.create()
	return container.renderToString(Evidence, {
		props: {
			surface,
			documentTypes: [{ value, label: "Respaldo requerido" }],
			defaultUploadType: value,
			canManageDocuments: true,
			scopeProductId: "tour-a",
			guideResources: [{ id: "guide-a", name: "Ana Pérez" }],
			availableProducts: [
				{ id: "tour-a", name: "Tour A", kind: "tour" },
				{ id: "tour-b", name: "Tour B", kind: "tour" },
			],
		},
	})
}
describe("requirement-specific tour evidence", () => {
	it("keeps inline submission in the tour and experience context even without line in the page URL", async () => {
		const html = await render("guide_credential")
		expect(html).toMatch(/action="[^"]*[?&](?:amp;|#38;)?line=tour/)
		expect(html).toMatch(/action="[^"]*[?&](?:amp;|#38;)?experience=tour-a/)
		expect(html).toMatch(/action="[^"]*[?&](?:amp;|#38;)?tab=activity/)
	})
	it("keeps national holder evidence independent from tour and territorial scopes", async () => {
		const html = await (
			await AstroContainer.create()
		).renderToString(Evidence, {
			props: {
				surface: "tour-activity",
				canManageDocuments: true,
				scopeProductId: null,
				availableProducts: [],
				holderSubject: { type: "person", reference: "provider-a" },
				policyRequirement: {
					key: "national.persona_natural.personal_identity",
					versionId: "policy-a",
					contextProductId: "tour-a",
				},
				documentTypes: [{ value: "government_id", label: "Identidad" }],
			},
		})
		expect(html).toContain('name="subjectReference" value="provider-a"')
		expect(html).toContain('name="subjectType" value="person"')
		expect(html).toContain('name="policyProductId" value="tour-a"')
		expect(html).not.toContain('name="scopeProductId"')
		expect(html).not.toContain('name="territoryCode"')
		expect(html).not.toContain('name="activityClass"')
		expect(html).not.toContain("data-evidence-subject-resource")
	})
	it.each(["ready", "in_review"])(
		"does not invite resubmission of a requirement that is %s",
		async (state) => {
			const container = await AstroContainer.create()
			const html = await container.renderToString(Evidence, {
				props: {
					surface: "tour-safety",
					canManageDocuments: true,
					scopeProductId: "tour-a",
					documentTypes: [{ value: "insurance::tour.insurance", label: "Seguro" }],
					requirementStates: { "tour.insurance": state },
				},
			})
			expect(html).not.toContain("data-optional-upload-form")
		}
	)
	it("keeps the correction editor available for an unmet requirement", async () => {
		const container = await AstroContainer.create()
		const html = await container.renderToString(Evidence, {
			props: {
				surface: "tour-safety",
				canManageDocuments: true,
				scopeProductId: "tour-a",
				documentTypes: [{ value: "insurance::tour.insurance", label: "Seguro" }],
				requirementStates: { "tour.insurance": "action_needed" },
			},
		})
		expect(html).toContain("data-optional-upload-form")
		expect(html).toContain("data-evidence-editor")
	})
	it("identifies a personal credential through a named registered guide", async () => {
		const html = await render("operating_license::tour.guide_credential")
		expect(html).toContain("Guía titular de la credencial")
		expect(html).toContain("Ana Pérez")
		expect(html).toContain('value="guide-a"')
		expect(html).not.toContain('value="legal_entity"')
		expect(html).not.toContain("Identificador del guía o recurso registrado")
	})
	it("identifies an operator licence through the business or a registered external executor", async () => {
		const html = await render("operating_license::tour.operator_license")
		expect(html).toContain('value="provider"')
		expect(html).toContain('value="legal_entity"')
		expect(html).toContain('value="third_party"')
		expect(html).not.toContain('value="person"')
	})
	it("asks for actual insurance coverage without selecting territory or activities", async () => {
		const html = await render("insurance::tour.insurance", "tour-safety")
		expect(html).toContain("Asegurado que figura en la póliza")
		expect(html).toContain("Nombre o razón social del asegurado")
		expect(html).not.toMatch(/value="BO-LP"[^>]*selected/)
		expect(html).not.toMatch(/name="activityClass"[^>]*checked/)
		expect(html).toContain("Vincular otras ofertas (opcional)")
		expect(html).not.toContain('placeholder="BO-LP o código de permiso"')
	})
	it("preserves the archival generic editor", async () => {
		const html = await render("operating_license", "archive")
		expect(html).toContain("Referencia del titular")
		expect(html).toContain("Territorios cubiertos (opcional)")
		expect(html).toContain('placeholder="Buscar país, región o ciudad"')
		expect(html).toContain("data-territory-picker")
	})
})

it("renews the selected expired document and accepts an explicit requirement choice without copying coverage", async () => {
	const container = await AstroContainer.create()
	const html = await container.renderToString(Evidence, {
		props: {
			surface: "tour-activity",
			canManageDocuments: true,
			scopeProductId: "tour-a",
			renewalDocumentId: "old",
			defaultUploadType: "operating_license::tour.guide_credential",
			documentTypes: [
				{ value: "operating_license::tour.guide_credential", label: "Credencial" },
				{ value: "operating_license::tour.operator_license", label: "Licencia" },
			],
			documents: [
				{
					id: "old",
					type: "operating_license",
					typeLabel: "Credencial",
					status: "verified",
					expiresAt: new Date("2020-01-01"),
					scopes: [],
					subjectType: "person",
					subjectReference: "guide-a",
				},
			],
			guideResources: [{ id: "guide-a", name: "Ana Pérez" }],
		},
	})
	expect(html).toContain('name="replacesDocumentId" value="old"')
	expect(html).toContain('name="type" value="operating_license::tour.guide_credential"')
	expect(html).toContain("Guía titular de la credencial")
	expect(html).not.toMatch(/value="guide-a"[^>]*selected/)
	expect(html).not.toMatch(/value="BO-LP"[^>]*selected/)
})
