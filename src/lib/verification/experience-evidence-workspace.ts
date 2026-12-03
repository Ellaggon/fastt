import type { ProviderVerificationWorkspaceModel } from "@/lib/provider-verification-workspace"
import { policyEvidencePlacement } from "@/lib/documents/evidence-classification"
import { presentPolicyEvidence } from "@/lib/commercial-policy/evidence-presentation"
import { safeExperienceRequirementsReturn } from "@/lib/auth/returnTo"
import { definedUploadType } from "@/lib/documents/definition-upload-type"
const evidenceNavigationLabels: Record<string, string> = {
	"bo.tour.operator_authorization": "Operador",
	"bo.tour.route_applicability_review": "Itinerario",
	"bo.tour.guide_credential": "Guías",
	"bo.tour.operational_safety": "Seguridad",
	"bo.tour.liability_insurance": "Responsabilidad civil",
}

export function legacyExperienceEvidenceSelection(
	model: ProviderVerificationWorkspaceModel,
	productId: string,
	url: URL
) {
	const renewalId = url.searchParams.get("renewDocumentId")
	const doc = renewalId
		? model.documents.find(
				(document) =>
					document.id === renewalId &&
					(!document.scopes.some((scope) => scope.scopeType === "product") ||
						document.scopes.some((scope) => scope.productId === productId))
			)
		: null
	if (renewalId && !doc) return null
	const [type, definitionId] = (url.searchParams.get("type") ?? "").split("::")
	if (!doc && !type) return null
	const matches = experienceEvidenceEntries(model).filter(({ requirement }) => {
		const ids = requirement.documentAcceptance!.alternatives.flatMap((alternative) =>
			alternative.allOf.map((part) => part.definitionVersionId)
		)
		if (doc) return Boolean(doc.definitionVersionId && ids.includes(doc.definitionVersionId))
		return (model.documentDefinitions ?? []).some(
			(definition) =>
				ids.includes(definition.id) &&
				(!definitionId || definition.id === definitionId) &&
				(definedUploadType(definition) ?? definition.family) === type
		)
	})
	return matches.length === 1 ? matches[0] : null
}

export function experienceEvidenceEntries(model: ProviderVerificationWorkspaceModel) {
	const definitions = (model.documentDefinitions ?? []).flatMap((definition) =>
		definition.key ? [{ ...definition, key: definition.key }] : []
	)
	const views = presentPolicyEvidence(
		model.policyDiagnosis,
		model.tourResources,
		model.canManageDocuments
	)
	return (model.policyDiagnosis?.applicableRequirements ?? [])
		.filter(
			(requirement) =>
				requirement.documentAcceptance &&
				policyEvidencePlacement(requirement, definitions, model.holderType).group !== "business"
		)
		.map((requirement) => {
			const ids = requirement.documentAcceptance!.alternatives.flatMap((alternative) =>
				alternative.allOf.map((part) => part.definitionVersionId)
			)
			return {
				requirement,
				navigationLabel:
					[
						...new Set(
							definitions
								.filter((definition) => ids.includes(definition.id))
								.map((definition) => evidenceNavigationLabels[definition.key] ?? definition.label)
						),
					].join(" / ") || "Respaldo",
				title:
					[
						...new Set(
							definitions
								.filter((definition) => ids.includes(definition.id))
								.map((definition) => definition.label)
						),
					].join(" / ") || "Respaldo requerido",
				view: views.find(
					(view) =>
						view.key === requirement.key && view.policyVersionId === requirement.policyVersionId
				)!,
			}
		})
}

export function experienceEvidenceHref(
	productId: string,
	key: string,
	policyVersionId: string,
	returnTo?: string | null
) {
	const params = new URLSearchParams({ requirement: key, policyVersion: policyVersionId })
	const safe = safeExperienceRequirementsReturn(returnTo)
	if (
		safe &&
		new URL(safe, "http://fastt.local").pathname ===
			`/product/${encodeURIComponent(productId)}/requirements`
	)
		params.set("returnTo", safe)
	return `/product/${encodeURIComponent(productId)}/verification?${params}`
}
