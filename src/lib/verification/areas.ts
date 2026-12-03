import type { ProviderVerificationWorkspaceModel } from "@/lib/provider-verification-workspace"
import type { ProviderDocumentRecord } from "@/lib/provider-documents"
import { verificationTabLabel, type VerificationTab } from "./navigation"
import {
	classifyProviderEvidence,
	documentVersionGroups,
} from "@/lib/documents/evidence-classification"

/** Public functional areas; casework domains remain internal routing keys. */
export function verificationAreas(model: ProviderVerificationWorkspaceModel) {
	const tabs = model.navigation?.tabs ?? ["identity", "business", "fiscal", "payments"]
	return tabs.map((id) => {
		const state =
			model.tourPlaybook.find((area) => area.id === id) ??
			model.trustLinks.find((area) => area.id === id)
		return {
			id,
			label: verificationTabLabel(id),
			stateLabel: state?.stateLabel ?? "Sin evaluar",
			uiState: state?.uiState ?? "not_started",
			reason:
				state && "reason" in state
					? state.reason
					: state && "description" in state
						? state.description
						: "",
		}
	})
}
export function documentVerificationArea(
	doc: ProviderDocumentRecord,
	model?: ProviderVerificationWorkspaceModel
): VerificationTab | null {
	const candidate = model?.documentDefinitions?.find(
		(definition) => definition.id === doc.definitionVersionId
	)
	const definition =
		doc.definition ??
		(candidate?.key ? { ...candidate, key: candidate.key, capture: candidate.capture } : null)
	return classifyProviderEvidence({ ...doc, definition }).area
}
export function areaDocumentGroups(
	documents: ProviderDocumentRecord[],
	area: VerificationTab,
	model: ProviderVerificationWorkspaceModel
) {
	const matching = documents.filter((doc) => documentVerificationArea(doc, model) === area)
	const selectedIds = new Set(model.kycSlots.map((slot) => slot.documentId).filter(Boolean))
	const requirements = model.accountPolicyEvidence?.items.filter((item) => item.area === area) ?? []
	const requirementFor = (id: string) =>
		requirements.find((item) => item.documents.some((doc) => doc.id === id))
	const policyDocumentTypes = new Set(
		requirements.flatMap((item) => item.documents.map((doc) => doc.type))
	)
	const groups = new Map<string, ProviderDocumentRecord[]>()
	for (const doc of matching) {
		const requirement = requirementFor(doc.id)
		const key = requirement
			? `requirement:${requirement.policyVersionId}:${requirement.key}`
			: ["government_id", "business_registration", "tax_document"].includes(doc.type)
				? doc.type
				: `${doc.definitionVersionId ?? doc.type}:${doc.subjectType ?? ""}:${doc.subjectReference ?? ""}`
		const group = groups.get(key) ?? []
		group.push(doc)
		groups.set(key, group)
	}
	const current = [...groups.values()].flatMap((group) => {
		// Generic legacy files are history once exact policy-backed evidence exists.
		if (!requirementFor(group[0].id) && policyDocumentTypes.has(group[0].type)) return []
		if (requirementFor(group[0].id) || group[0].definitionVersionId) {
			return documentVersionGroups(group).current.map((doc) => ({
				...doc,
				typeLabel: doc.definition?.label ?? requirementFor(doc.id)?.label ?? doc.typeLabel,
			}))
		}
		const selected =
			group.find((doc) => selectedIds.has(doc.id)) ??
			group.find((doc) => doc.status !== "superseded")
		if (!selected) return []
		const requirement = requirementFor(selected.id)
		return [
			{
				...selected,
				typeLabel: selected.definition?.label ?? requirement?.label ?? selected.typeLabel,
			},
		]
	})
	const currentIds = new Set(current.map((doc) => doc.id))
	return { current, history: matching.filter((doc) => !currentIds.has(doc.id)) }
}
export function caseVerificationArea(
	item: { domain: string; sourceType: string; sourceRef: string },
	documents: ProviderDocumentRecord[],
	model?: ProviderVerificationWorkspaceModel
): VerificationTab | null {
	if (item.sourceType === "ProviderDocument") {
		const doc = documents.find((doc) => doc.id === item.sourceRef)
		return doc ? documentVerificationArea(doc, model) : null
	}
	if (item.domain === "verification") return "business"
	if (item.domain === "fiscal") return "fiscal"
	if (item.domain === "payments") return "payments"
	return null
}

export function experienceDocumentGroups(documents: ProviderDocumentRecord[]) {
	const matching = documents.filter((doc) => classifyProviderEvidence(doc).group === "experience")
	return documentVersionGroups(matching)
}

export function documentCaseLabel(
	item: { sourceType?: string; sourceRef?: string },
	documents: ProviderDocumentRecord[]
) {
	if (item.sourceType !== "ProviderDocument") return null
	const doc = documents.find((document) => document.id === item.sourceRef)
	return doc ? classifyProviderEvidence(doc).label : null
}

export function missingAreaRequirements(
	current: ProviderDocumentRecord[],
	area: VerificationTab,
	model: ProviderVerificationWorkspaceModel
) {
	const currentIds = new Set(current.map((doc) => doc.id))
	return (
		model.accountPolicyEvidence?.items.filter(
			(item) => item.area === area && !item.documents.some((doc) => currentIds.has(doc.id))
		) ?? []
	)
}
