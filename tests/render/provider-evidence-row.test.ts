import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import ProviderEvidenceRow from "@/components/admin/ProviderEvidenceRow.astro"
import type { ProviderDocumentRecord } from "@/lib/provider-documents"

const labels = [
	"Existencia de la entidad titular",
	"Representación vigente de la entidad",
	"Habilitacion turistica del operador",
	"Revision de permisos del itinerario",
	"Credencial personal del guia",
	"Protocolo de seguridad y emergencias",
	"Responsabilidad civil de la actividad",
	"Identificación fiscal del titular en Bolivia",
]
const doc: ProviderDocumentRecord = {
	id: "doc-a",
	providerId: "provider-a",
	type: "guide_credential",
	typeLabel: labels[4],
	status: "verified",
	statusLabel: "Verificado",
	tone: "success",
	fileUrl: "private-key",
	fileName: "sintetico.pdf",
	mimeType: "application/pdf",
	sizeBytes: 1024,
	submissionNotes: null,
	issuedAt: null,
	reviewedBy: null,
	createdAt: null,
	updatedAt: null,
	reviewNotes: "Solo prueba",
	reviewedAt: new Date("2026-12-01T12:00:00Z"),
	issuer: "Emisor de prueba",
	expiresAt: new Date("2026-12-31T12:00:00Z"),
	subjectType: "person",
	subjectReference: "guide-a",
	scopes: [],
}
const cases = [
	{ id: "review-a", sourceType: "ProviderDocument", sourceRef: doc.id, status: "resolved" },
]

describe("compact provider evidence", () => {
	it.each(labels)("preserves the exact requirement title: %s", async (typeLabel) => {
		const container = await AstroContainer.create()
		const html = await container.renderToString(ProviderEvidenceRow, {
			props: {
				document: { ...doc, typeLabel },
				cases,
				canPreview: true,
				context: "Guía de prueba · Paseo de prueba",
			},
		})
		expect(html).toContain(typeLabel)
		expect(html).toContain("Verificado")
		expect(html).toContain("Guía de prueba · Paseo de prueba")
		expect(html).toContain("/admin/cases/review-a")
		expect(html).not.toContain("private-key")
		expect(html).toMatch(/<details[^>]*>\s*<summary[^>]*>Detalles/)
	})
	it("preserves controlled actions without granting file access", async () => {
		const container = await AstroContainer.create()
		const html = await container.renderToString(ProviderEvidenceRow, {
			props: { document: doc, cases, canPreview: false, allowWithdrawal: true },
		})
		expect(html).not.toContain("data-document-open=")
		expect(html).toContain('name="withdrawVerification"')
		expect(html).toContain('name="reviewNotes" required')
		expect(html).toContain("Confirmar retiro")
	})
	it("keeps experience evidence visible before secondary history without changing review routes", () => {
		const source = readFileSync(
			new URL("../../src/pages/admin/providers/[providerId]/index.astro", import.meta.url),
			"utf8"
		)
		const evidence = source.slice(
			source.indexOf('id="experience-evidence"'),
			source.indexOf('id="historial"')
		)
		expect(evidence).toContain("Respaldos de experiencias")
		expect(evidence.indexOf("currentExperienceDocuments.map")).toBeLessThan(
			evidence.indexOf("<details")
		)
		expect(evidence).toContain("data-experience-evidence-history")
		expect(evidence).toContain("Verificación de las experiencias")
		expect(source).toContain("Verificación del negocio")
		expect(source).toContain("data-missing-business-evidence")
		expect(source).toContain("data-unclassified-evidence")
		expect(evidence).toContain("ProviderEvidenceRow")
		expect(source).toContain("classifyProviderEvidence(doc).label")
		expect(source).not.toContain("!accountDocumentIds.has(doc.id)")
		expect(source).not.toContain("ProviderCaseReview")
	})
})
