import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { expect, it } from "vitest"
import CommonTemplate from "@/components/provider/CommonAgreementTemplate.astro"
import type { CommonAgreementPreview } from "@/modules/financial/infrastructure/repositories/CommonAgreementTemplateRepository"
async function render(preview: CommonAgreementPreview) {
	const container = await AstroContainer.create()
	return container.renderToString(CommonTemplate, { props: { preview } })
}
it("identifies missing common publication as Fastt's task, not an individual contract request", async () => {
	const html = await render({ status: "not_configured" })
	expect(html).toContain("Fastt aún no publicó las condiciones comunes")
	expect(html).toContain("No necesitas redactar un acuerdo")
	expect(html).not.toContain("<form")
	expect(html).not.toContain('name="consent"')
})
it("shows common published terms without creating a fictitious individual agreement", async () => {
	const html = await render({
		status: "selected",
		sellerName: "Synthetic supplier",
		template: {
			key: "synthetic",
			version: 1,
			label: "Common synthetic terms",
			status: "published",
			scope: {
				line: "tour",
				contractCountry: "BO",
				collectionModel: "property_collect",
				holderTypes: ["entidad"],
				language: "es",
			},
			terms: {
				commissionPercent: 12,
				currency: "BOB",
				effectiveFrom: "2026-01-01",
				effectiveTo: "2026-12-31",
				commissionBase: "Synthetic base",
				paymentTiming: "Synthetic timing",
				cancellationTerms: "Synthetic cancellations",
				settlementTerms: "Synthetic settlement",
				fiscalResponsibilities: "Synthetic fiscal terms",
				fullTerms: "Synthetic common conditions, not a contract",
				documentReference: "synthetic-only",
			},
			publication: {
				approvedBy: "synthetic-reviewer",
				approvalReference: "synthetic-reference",
				approvedAt: "2026-01-01T00:00:00Z",
				publishedAt: "2026-01-01T00:00:00Z",
			},
		},
	})
	expect(html).toContain("Common synthetic terms")
	expect(html).toContain("Synthetic supplier")
	expect(html).toContain("12%")
	expect(html).toContain("no registra tu aceptación")
	expect(html).not.toContain('data-standard-form="accept"')
	expect(html).not.toContain('name="agreementId"')
})
