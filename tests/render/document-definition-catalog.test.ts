import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { expect, it, vi } from "vitest"
import { policyFamilies } from "@/lib/commercial-policy/composition"

const mocks = vi.hoisted(() => ({ rows: [] as unknown[] }))
vi.mock("@/shared/infrastructure/db/compat", async (original) => ({
	...(await original<Record<string, unknown>>()),
	db: {
		select: () => ({
			from: () => ({
				innerJoin: () => ({ orderBy: () => ({ limit: async () => mocks.rows }) }),
			}),
		}),
	},
}))

import Catalog from "@/components/admin/DocumentDefinitionCatalog.astro"

it("offers every canonical compliance family and legacy document family when creating a version", async () => {
	const container = await AstroContainer.create()
	const html = await container.renderToString(Catalog, { props: { canEdit: true } })
	for (const family of policyFamilies) expect(html).toContain(`value="${family}"`)
	for (const family of [
		"government_id",
		"business_registration",
		"tax_document",
		"operating_license",
		"insurance",
		"ownership_proof",
		"address_proof",
	])
		expect(html).toContain(`value="${family}"`)
})

it("does not offer the definition editor without edit permission", async () => {
	const container = await AstroContainer.create()
	const html = await container.renderToString(Catalog, { props: { canEdit: false } })
	expect(html).not.toContain('name="family"')
})

it("identifies the stable key, family and expiration rule of a draft version", async () => {
	mocks.rows = [
		{
			key: "bo.tour.guide_credential",
			definition: {
				id: "synthetic-draft",
				label: "Credencial de guía",
				version: 2,
				status: "draft",
				family: "operational_resources",
				description: "Verificación de vigencia",
				captureJson: {
					version: 1,
					issuer: "required",
					issuedAt: "required",
					expiresAt: "required",
					allowedSubjectTypes: ["person"],
					issuerCountries: [],
					requiredScopes: ["territory", "activity"],
				},
			},
		},
	]
	const container = await AstroContainer.create()
	const html = await container.renderToString(Catalog, { props: { canEdit: false } })
	expect(html).toContain("bo.tour.guide_credential")
	expect(html).toContain("operational_resources")
	expect(html).toContain("Vencimiento")
	expect(html).toContain("Obligatorio")
	expect(html).toContain("Borrador")
	expect(html).toContain("font-medium text-slate-100")
	expect(html).toContain("text-sm text-slate-300")
})
