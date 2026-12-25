export function dashboardEntry(input: {
	providerId: string | null
	providerIntent: boolean
	canReadAdmin: boolean
	onboarding: () => string
}) {
	if (input.providerId) return null
	if (input.providerIntent) return input.onboarding()
	return input.canReadAdmin ? "/admin" : "/trips"
}

export function needsProviderSetup(providerId: string | null, guidedEnabled: boolean) {
	return !providerId && guidedEnabled
}
