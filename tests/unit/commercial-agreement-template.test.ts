import { describe, expect, it } from "vitest"
import {
	agreementTemplateDraftSchema,
	publishedAgreementTemplateSchema,
	selectAgreementTemplate,
} from "@/modules/financial/domain/commercial-agreement-template"

const draft = {
	key: "synthetic-tours",
	version: 1,
	label: "Synthetic test only",
	status: "draft",
	scope: {
		line: "tour",
		contractCountry: "BO",
		collectionModel: "property_collect",
		holderTypes: ["persona_natural", "entidad"],
		language: "es",
	},
	terms: {},
}
const published = {
	...draft,
	status: "published",
	terms: {
		commissionPercent: 12,
		commissionBase: "Synthetic commission base for tests only.",
		currency: "BOB",
		effectiveFrom: "2026-01-01",
		effectiveTo: "2026-12-31",
		paymentTiming: "Synthetic payment timing only.",
		cancellationTerms: "Synthetic cancellation terms only.",
		settlementTerms: "Synthetic settlement conditions only.",
		fiscalResponsibilities: "Synthetic fiscal responsibilities only.",
		fullTerms:
			"Synthetic contract for automated tests only. These conditions are not an offer, approved economics, or a real supplier agreement.",
		documentReference: "synthetic-fixture-only",
	},
	publication: {
		approvedBy: "test-actor",
		approvalReference: "test-approval",
		approvedAt: "2026-01-01T00:00:00Z",
		publishedAt: "2026-01-01T01:00:00Z",
	},
}
const context = {
	line: "tour",
	contractCountry: "BO",
	collectionModel: "property_collect",
	holderType: "entidad",
	language: "es",
	onDate: "2026-11-24",
}

describe("standard commercial template contract", () => {
	it("keeps incomplete drafts without invented economics and refuses publication", () => {
		expect(agreementTemplateDraftSchema.parse(draft).terms).toEqual({})
		expect(
			publishedAgreementTemplateSchema.safeParse({ ...draft, status: "published" }).success
		).toBe(false)
		expect(
			publishedAgreementTemplateSchema.safeParse({
				...published,
				terms: { ...published.terms, commissionPercent: undefined },
			}).success
		).toBe(false)
		expect(
			publishedAgreementTemplateSchema.safeParse({
				...published,
				terms: { ...published.terms, commissionPercent: 0 },
			}).success
		).toBe(true)
	})
	it.each(["persona_natural", "entidad"])("selects the same standard for %s", (holderType) => {
		expect(selectAgreementTemplate([published], { ...context, holderType }).status).toBe("selected")
	})
	it("ignores drafts and retired versions", () => {
		expect(
			selectAgreementTemplate([draft, { ...published, status: "retired" }], context).status
		).toBe("not_configured")
	})
	it("rejects ambiguity instead of silently choosing a newer version", () => {
		expect(selectAgreementTemplate([published, { ...published, version: 2 }], context).status).toBe(
			"conflict"
		)
	})
	it.each([
		{ line: "hotel" },
		{ contractCountry: "PE" },
		{ collectionModel: "fastt_collect" },
		{ onDate: "2027-01-01" },
		{ onDate: "2025-12-31" },
		{ language: "en" },
	])("does not match uncovered contexts %j", (change) => {
		expect(selectAgreementTemplate([published], { ...context, ...change }).status).toBe(
			"not_configured"
		)
	})
	it("fails closed on malformed configuration or missing context", () => {
		expect(selectAgreementTemplate([published, {}], context).status).toBe("invalid_configuration")
		expect(selectAgreementTemplate([published], {}).status).toBe("invalid_configuration")
		expect(
			publishedAgreementTemplateSchema.safeParse({
				...published,
				publication: { ...published.publication, approvedAt: "2027-01-01T00:00:00Z" },
			}).success
		).toBe(false)
	})
	it("does not mutate the catalogue or grant operational permissions", () => {
		const before = JSON.stringify(published)
		const result = selectAgreementTemplate([published], context)
		expect(JSON.stringify(published)).toBe(before)
		expect(Object.keys(result).sort()).toEqual(["status", "template"])
	})
})
