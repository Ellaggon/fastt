import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { describe, expect, it } from "vitest"
import ProviderStandardCommercialAgreement from "@/components/provider/ProviderStandardCommercialAgreement.astro"
import type { AgreementRow } from "@/modules/financial/commercial-agreements"
const base: AgreementRow = {
	id: "synthetic-agreement",
	providerId: "synthetic-provider",
	line: "tour",
	version: 1,
	status: "requested",
	termsHash: "a".repeat(64),
	termsJson: {
		standardSource: { template: { label: "Synthetic standard", version: 1 } },
		sellerName: "Synthetic test only",
		commissionPercent: 12,
		currency: "BOB",
		effectiveFrom: "2020-01-01",
		effectiveTo: "2099-12-31",
		paymentTiming: "Synthetic timing",
		commissionBase: "Synthetic base",
		cancellationTerms: "Synthetic cancellations",
		settlementTerms: "Synthetic reconciliation",
		fiscalResponsibilities: "Synthetic fiscal",
		fullTerms: "Synthetic full terms only",
		documentReference: "synthetic-only",
	},
	authorizedSignerUserId: "synthetic-signer",
	representationReference: "synthetic-authorization",
	requestedByUserId: "synthetic-signer",
	offeredByUserId: null,
	offeredAt: null,
	acceptedByUserId: null,
	acceptedAt: null,
	acceptanceHash: null,
	caseId: null,
	createdAt: new Date(),
	updatedAt: new Date(),
}
async function render(props: Record<string, unknown> = {}) {
	const container = await AstroContainer.create()
	return container.renderToString(ProviderStandardCommercialAgreement, {
		props: {
			userId: "synthetic-signer",
			canEdit: true,
			canPrepare: true,
			collectionModel: "property_collect",
			...props,
		},
		request: new Request("http://localhost/provider/settings/commercial-agreement?scope=tour"),
	})
}
describe("supplier standard agreement self-service", () => {
	it("does not show a generation action when preflight is blocked", async () => {
		const html = await render({
			canPrepare: false,
			authorities: [
				{
					id: "synthetic-authorization",
					signerUserId: "synthetic-signer",
					label: "Synthetic representative",
				},
			],
		})
		expect(html).not.toContain('data-standard-form="generate"')
		expect(html).toContain("Resuelve el siguiente paso")
	})
	it("distinguishes acceptance from current validity", async () => {
		const html = await render({ current: { ...base, status: "accepted" }, validity: "expired" })
		expect(html).toContain("Aceptado · vencido")
		expect(html).not.toContain('data-standard-form="accept"')
	})
	it("shows the reviewed signer and generation action without an acceptance checkbox", async () => {
		const html = await render({
			authorities: [
				{
					id: "synthetic-authorization",
					signerUserId: "synthetic-signer",
					label: "Synthetic representative",
				},
			],
		})
		expect(html).toContain("Preparar mis condiciones")
		expect(html).toContain('data-signer="synthetic-signer"')
		expect(html).not.toContain('name="consent"')
	})
	it("keeps a prepared snapshot separate from the act of acceptance", async () => {
		const html = await render({ current: base })
		expect(html).toContain("Lista para revisar")
		expect(html).toContain("Revisar propuesta vigente")
		expect(html).not.toContain('name="consent"')
	})
	it("requires an unchecked explicit consent for the exact offered version", async () => {
		const html = await render({ current: { ...base, status: "offered" } })
		expect(html).toContain('data-standard-form="accept"')
		expect(html).toContain('name="termsHash"')
		expect(html).toContain("Aceptar esta versión")
		expect(html).not.toMatch(/<input[^>]*checked/)
	})
	it("does not offer acceptance to another account user", async () => {
		const html = await render({ current: { ...base, status: "offered" }, userId: "another-user" })
		expect(html).not.toContain('data-standard-form="accept"')
		expect(html).toContain("persona cuyas facultades se verificaron")
	})
	it("keeps acceptance available to the exact signer without profile-edit access", async () => {
		const html = await render({ current: { ...base, status: "offered" }, canEdit: false })
		expect(html).toContain('data-standard-form="accept"')
		expect(html).not.toMatch(/<input[^>]*name="consent"[^>]*disabled/)
		expect(html).not.toMatch(/<button[^>]*\sdisabled(?:\s|=|>)[^>]*>[\s\S]*?Aceptar esta versión/)
	})
	it("explains missing authority and direct collection without creating a proposal", async () => {
		expect(await render()).toContain("Falta vincular al firmante")
		const html = await render({ collectionModel: "platform_collect" })
		expect(html).toContain("Falta declarar el cobro")
		expect(html).not.toContain('data-standard-form="generate"')
	})
})
