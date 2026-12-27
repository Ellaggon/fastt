import { expect, it } from "vitest"
import { dashboardEntry, needsProviderSetup } from "../../src/lib/auth/dashboard-entry"
import { providerOnboardingLegacyHref } from "../../src/lib/onboarding/providerOnboardingRollout"

const traveler = {
	providerId: null,
	providerIntent: false,
	canReadAdmin: false,
	onboarding: providerOnboardingLegacyHref,
}
it("routes travelers and administrators without requiring a business", () => {
	expect(dashboardEntry(traveler)).toBe("/trips")
	expect(dashboardEntry({ ...traveler, canReadAdmin: true })).toBe("/admin")
})
it("keeps the provider workspace for members", () => {
	expect(dashboardEntry({ ...traveler, providerId: "member" })).toBeNull()
	expect(needsProviderSetup("member", true)).toBe(false)
})
it("ends legacy onboarding at the form even for an explicit provider request", () => {
	expect(dashboardEntry({ ...traveler, providerIntent: true })).toBe(
		"/provider/settings/profile?onboarding=legacy"
	)
	expect(needsProviderSetup(null, false)).toBe(false)
	expect(needsProviderSetup(null, true)).toBe(true)
})
