import { db, eq, Provider } from "@/shared/infrastructure/db/compat"
import type { SidebarDisclosureMode } from "@/lib/backoffice-governance"
import { getProviderSessionSurfaceFromRequest } from "@/lib/auth/providerSessionSurface"
import type { ProviderSessionSurface } from "@/lib/auth/authCache"
import { getUserFromRequest, type AuthUser } from "@/lib/auth/getUserFromRequest"
import { getProviderUserWorkspacePreferenceRead } from "@/lib/providerUserWorkspacePreference"
import type { ProviderWorkspaceCapabilities } from "@/lib/workspace/providerWorkspaceCapabilities"
import { resolveProviderWorkspaceCapabilities } from "@/lib/workspace/providerWorkspaceCapabilities"
import { isLightweightHostingEvaluation } from "@/lib/platform/hosting-evaluation"
import {
	getProviderSidebarFallbackData,
	getProviderSidebarData,
	type ProviderSidebarData,
} from "@/lib/dashboard/providerSidebarReadiness"

export type WorkspaceRequestContext = {
	user: AuthUser | null
	provider: ProviderSessionSurface | null
	sidebarDataPromise: Promise<ProviderSidebarData | null>
	businessNamePromise?: Promise<string | null>
	workspaceExperience: "essential" | "professional"
	showProfessionalToggle: boolean
}

export type WorkspaceShellContext = {
	user: AuthUser | null
	provider: ProviderSessionSurface | null
	sidebarData: ProviderSidebarData | null
	businessName?: string | null
	workspaceExperience: "essential" | "professional"
	effectiveWorkspaceExperience: "essential" | "professional"
	workspaceCapabilities: ProviderWorkspaceCapabilities
	workspaceExperienceLockedReason: string | null
	disclosureMode: SidebarDisclosureMode
	showProfessionalToggle: boolean
}

export async function buildWorkspaceRequestContext(
	request: Request
): Promise<WorkspaceRequestContext> {
	const user = await getUserFromRequest(request)
	const provider = user ? await getProviderSessionSurfaceFromRequest(request, user) : null
	const userPreference =
		provider && user
			? await getProviderUserWorkspacePreferenceRead({
					providerId: provider.providerId,
					userId: user.id,
				})
			: null
	const workspaceExperience = userPreference?.schemaAvailable
		? userPreference.experience
		: "essential"
	const evaluation = isLightweightHostingEvaluation(request)
	const startedAt = performance.now()
	const trace = (stage: string) => {
		if (evaluation)
			console.info("[fastt] workspace context", {
				stage,
				elapsedMs: Math.round(performance.now() - startedAt),
			})
	}
	const sidebarContext = {
		userId: user?.id,
		providerRole: provider?.role,
		workspaceExperience,
	}
	const sidebarDataPromise = provider
		? (evaluation
				? getProviderSidebarFallbackData(provider.providerId, sidebarContext)
				: getProviderSidebarData(provider.providerId, sidebarContext)
			)
				.catch(async (error) => {
					console.error("Provider sidebar readiness failed; using navigation fallback.", error)
					if (evaluation) return null
					return getProviderSidebarFallbackData(provider.providerId, sidebarContext).catch(
						(fallbackError) => {
							console.error("Provider sidebar navigation fallback failed.", fallbackError)
							return null
						}
					)
				})
				.finally(() => trace("sidebar:done"))
		: Promise.resolve(null)

	const businessNamePromise = provider
		? db
				.select({ displayName: Provider.displayName, legalName: Provider.legalName })
				.from(Provider)
				.where(eq(Provider.id, provider.providerId))
				.then(([row]) =>
					row ? row.displayName?.trim() || row.legalName?.trim() || "Tu negocio" : null
				)
				.catch((error) => {
					console.error("Workspace business identity unavailable", error)
					return null
				})
				.finally(() => trace("business-name:done"))
		: Promise.resolve(null)
	return {
		user,
		provider,
		sidebarDataPromise,
		businessNamePromise,
		workspaceExperience,
		showProfessionalToggle: Boolean(provider),
	}
}

export async function resolveWorkspaceShellContext(
	context: WorkspaceRequestContext
): Promise<WorkspaceShellContext> {
	const [sidebarData, businessName] = await Promise.all([
		context.sidebarDataPromise,
		context.businessNamePromise,
	])
	const fallbackCapabilities = resolveProviderWorkspaceCapabilities({
		ratePlanCount: 0,
		variantCount: 0,
		activePriceRuleCount: 0,
		activeRestrictionCount: 0,
	})
	const effectiveWorkspaceExperience =
		sidebarData?.experience?.effective ?? context.workspaceExperience
	const disclosureMode =
		sidebarData?.disclosureMode ??
		(effectiveWorkspaceExperience === "professional" ? "professional-tools" : "small-provider")

	return {
		user: context.user,
		provider: context.provider,
		sidebarData,
		businessName,
		workspaceExperience: context.workspaceExperience,
		effectiveWorkspaceExperience,
		workspaceCapabilities: sidebarData?.capabilities ?? fallbackCapabilities,
		workspaceExperienceLockedReason: sidebarData?.experience?.lockedReason ?? null,
		disclosureMode,
		showProfessionalToggle: context.showProfessionalToggle,
	}
}
