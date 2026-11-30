import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { expect, it } from "vitest"
import CaseSignerReview from "@/components/admin/cases/CaseSignerReview.astro"
async function render(authorizations: { label: string; validUntil: Date }[] = []) {
	const container = await AstroContainer.create()
	return container.renderToString(CaseSignerReview, { props: { providerId: "synthetic-provider", documentId: "synthetic-document", documentLabel: "Representación vigente de la entidad", caseId: "synthetic-case", members: [{ id: "synthetic-signer", label: "Synthetic signer" }], authorizations } })
}
it("binds the exact reviewed evidence without accepting an agreement or preselecting consent", async () => {
	const html = await render()
	expect(html).toContain('name="documentId" value="synthetic-document"')
	expect(html).toContain('value="case:synthetic-case"')
	expect(html).toContain('name="signerUserId"')
	expect(html).not.toMatch(/<input[^>]*checked/)
	expect(html).not.toContain('name="consent"')
	expect(html).toContain("Esto no acepta ningún acuerdo")
})
it("shows an existing reviewed authorization instead of requiring another routine submission", async () => {
	const html = await render([{ label: "Synthetic signer", validUntil: new Date("2030-01-01") }])
	expect(html).toContain("Facultades registradas hasta")
	expect(html).not.toContain('data-standard-form="signer"')
})
