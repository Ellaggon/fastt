import { describe, expect, it } from "vitest"

import { tourPreparationNextHref } from "@/lib/playbook/launch-tour"
import { resolveTourPlaybookContext } from "@/lib/playbook/tour-playbook-context"

import { resolveProviderOnboardingEntry } from "@/lib/onboarding/providerOnboardingEntry"

const base = {
	explicitProviderIntent: true,
	selectedVertical: "tour" as const,
	enrolledLines: ["tour"] as const,
	profile: { timezone: "America/Santiago", defaultCurrency: "CLP", supportEmail: "ops@fastt.test" },
	activeSessions: [],
	firstProduct: null,
}

describe("provider onboarding entry", () => {
	it("keeps a visitor without a business in the selected provider journey", () => {
		expect(resolveProviderOnboardingEntry({ ...base, hasProvider: false })).toMatchObject({
			kind: "redirect",
			href: "/provider/onboarding/business?vertical=tour",
		})
	})

	it("resumes an active preparation session before using any other state", () => {
		expect(
			resolveProviderOnboardingEntry({
				...base,
				hasProvider: true,
				activeSessions: [
					{
						productId: "tour-1",
						vertical: "tour",
						productName: "Tour",
						stepId: "rate",
						href: "/rates/plans/manage?productId=tour-1",
					},
				],
			})
		).toMatchObject({
			kind: "redirect",
			href: "/rates/plans/manage?productId=tour-1",
			vertical: "tour",
		})
	})

	it("resumes a first draft in presentation and continues preparing the same experience", () => {
		const entry = resolveProviderOnboardingEntry({
			...base,
			hasProvider: true,
			firstProduct: { id: "tour-1", productType: "Tour", publicationState: "draft" },
		})
		expect(entry).toMatchObject({
			kind: "redirect",
			href: "/product/tour-1/presentation?playbook=launch-tour&step=create&flow=create&tourFlowVersion=2",
		})
		if (entry.kind !== "redirect") throw new Error("Expected a draft resume destination")
		const resumed = new URL(entry.href, "https://fastt.test")
		expect(resolveTourPlaybookContext(resumed, "tour-1")).toMatchObject({
			part: "prepare",
			playbookId: "launch-tour",
		})
		expect(tourPreparationNextHref(resumed.searchParams, { productId: "tour-1" }, "create")).toBe(
			"/product/tour-1/subtype?playbook=launch-tour&step=subtype&flow=create&tourFlowVersion=2"
		)
	})

	it("sends a ready first offer to preview and an already published offer to operations", () => {
		expect(
			resolveProviderOnboardingEntry({
				...base,
				hasProvider: true,
				firstProduct: { id: "hotel-1", productType: "Hotel", publicationState: "ready" },
			})
		).toMatchObject({
			kind: "redirect",
			href: "/product/hotel-1/preview?playbook=launch&step=preview&flow=create",
		})
		expect(
			resolveProviderOnboardingEntry({
				...base,
				hasProvider: true,
				firstProduct: { id: "hotel-1", productType: "Hotel", publicationState: "published" },
			})
		).toMatchObject({ kind: "redirect", href: "/dashboard" })
	})

	it("recovers a provider without an offer through contact or the selected product", () => {
		expect(
			resolveProviderOnboardingEntry({
				...base,
				hasProvider: true,
				profile: { timezone: "America/Santiago", defaultCurrency: "CLP", supportEmail: "" },
			})
		).toMatchObject({ kind: "redirect", href: "/provider/onboarding/business?vertical=tour" })
		expect(resolveProviderOnboardingEntry({ ...base, hasProvider: true })).toMatchObject({
			kind: "redirect",
			href: "/product/create?type=Tour&playbook=launch-tour&step=create&flow=create",
		})
	})

	it("does not skip a pending holder declaration when contact is already complete", () => {
		expect(
			resolveProviderOnboardingEntry({
				...base,
				hasProvider: true,
				holderDeclarationPending: true,
			})
		).toMatchObject({
			kind: "redirect",
			href: "/provider/onboarding/business?vertical=tour",
			reason: "holder_declaration_pending",
		})
	})

	it("does not let the onboarding cookie replace the enrolled line", () => {
		expect(
			resolveProviderOnboardingEntry({
				...base,
				hasProvider: true,
				selectedVertical: "hotel",
				enrolledLines: ["tour"],
			})
		).toMatchObject({
			kind: "redirect",
			href: "/product/create?type=Tour&playbook=launch-tour&step=create&flow=create",
			vertical: "tour",
		})
		expect(
			resolveProviderOnboardingEntry({
				...base,
				hasProvider: true,
				selectedVertical: "tour",
				enrolledLines: [],
			})
		).toEqual({ kind: "render-service-choice" })
	})

	it("keeps both lines when the provider adds the other service", () => {
		expect(
			resolveProviderOnboardingEntry({
				...base,
				hasProvider: true,
				enrolledLines: ["lodging", "tour"],
				choosingAdditionalLine: true,
			})
		).toEqual({ kind: "render-service-choice" })
		expect(
			resolveProviderOnboardingEntry({
				...base,
				hasProvider: true,
				enrolledLines: ["lodging", "tour"],
			})
		).toEqual({ kind: "render-service-choice" })
	})

	it("does not assume provider intent for a traveler without a business", () => {
		expect(
			resolveProviderOnboardingEntry({
				...base,
				hasProvider: false,
				explicitProviderIntent: false,
				selectedVertical: null,
			})
		).toEqual({ kind: "render-welcome" })
	})
})
