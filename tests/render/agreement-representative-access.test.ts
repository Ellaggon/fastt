import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { expect, it } from "vitest"
import RepresentativeAccess from "@/components/admin/AgreementRepresentativeAccess.astro"
it("keeps limited access separate from signing authority and offers a deliberate confirmation", async () => {
	const container = await AstroContainer.create()
	const html = await container.renderToString(RepresentativeAccess, {
		props: {
			providerId: "synthetic-provider",
			links: [
				{
					id: "synthetic-link",
					email: "signer@example.test",
					token: "synthetic-token",
					status: "pending",
					expiresAt: new Date("2099-01-01"),
				},
			],
		},
		request: new Request("http://localhost/admin/commercial-agreement-signers"),
	})
	expect(html).toContain("No incorpora personal al equipo")
	expect(html).toContain("Preparar vinculación de cuenta")
	expect(html).toContain("Pendiente de confirmación de la cuenta")
	expect(html).toContain("Copiar enlace")
	expect(html).toContain('data-method="DELETE"')
	expect(html).not.toMatch(/<input[^>]*checked/)
	expect(html).not.toContain("Enviar invitación")
})
