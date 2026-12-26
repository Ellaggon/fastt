import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { describe, expect, it } from "vitest"
import Identity from "@/components/provider/ProviderRegisterIdentityFields.astro"
import Profile from "@/components/provider/ProviderProfileForm.astro"

describe("onboarding form disclosure", () => {
	it("keeps optional legal fields submitted while collapsing them initially", async () => {
		const container = await AstroContainer.create()
		const html = await container.renderToString(Identity, {
			props: { onboarding: true, draft: { values: { payoutCountry: "PE" } } },
		})
		expect(html).toMatch(/<details\s+class=/)
		expect(html).toMatch(/name="payoutCountry"[^>]*value="PE"/)
		expect(html).toContain('name="displayName"')
	})

	it("opens optional fields when a returned validation error needs attention", async () => {
		const container = await AstroContainer.create()
		const html = await container.renderToString(Identity, {
			props: { onboarding: true, fieldErrors: { payoutCountry: "invalid" } },
		})
		expect(html).toMatch(/<details\s+open/)
	})

	it("preserves canonical submitted values and the next step with readable labels", async () => {
		const container = await AstroContainer.create()
		const html = await container.renderToString(Profile, {
			props: {
				onboarding: true,
				redirectTo: "/product/create?type=Tour",
				draft: {
					values: {
						timezone: "Europe/Madrid",
						defaultCurrency: "EUR",
						supportEmail: "test@example.test",
					},
				},
			},
		})
		expect(html).toMatch(/value="Europe\/Madrid"\s+selected/)
		expect(html).toMatch(/value="EUR"\s+selected/)
		expect(html).toContain("España · Madrid")
		expect(html).toContain("Euros (EUR)")
		expect(html).toContain('name="onboardingNext"')
		expect(html).toContain('value="test@example.test"')
	})
})
