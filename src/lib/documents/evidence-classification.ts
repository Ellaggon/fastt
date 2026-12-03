import type { ProviderDocumentRecord } from "@/lib/provider-documents"
import { documentCaptureSchema } from "@/shared/domain/document-definition"
import { definedUploadType } from "./definition-upload-type"
import { isProviderDocumentExpired } from "@/lib/provider-document-validity"
import type { CommercialPolicyRequirement } from "@/lib/commercial-policy/evaluate"

export type EvidenceArea = "identity" | "business" | "fiscal"

/** Pending/rejected renewals do not erase a still-valid predecessor. */
export function documentVersionGroups<T extends { status: string }>(documents: readonly T[]) {
	return {
		current: documents.filter((document) => document.status !== "superseded"),
		history: documents.filter((document) => document.status === "superseded"),
	}
}
export type EvidenceDefinition = {
	id: string
	key: string
	label: string
	family: string
	capture: unknown
}
export type EvidenceClassification = {
	group: "business" | "experience" | "unclassified"
	area: EvidenceArea | null
	label: string
	basis: "definition" | "legacy" | "scope" | "unresolved"
	reason: string | null
}
const accountAreas: Record<string, EvidenceArea> = {
	government_id: "identity",
	business_registration: "business",
	tax_document: "fiscal",
}
const operationalTypes = new Set([
	"operating_license",
	"guide_credential",
	"route_review",
	"safety_protocol",
	"insurance",
])

/** Navigation/presentation only. Classification never grants evidence applicability. */
export function classifyProviderEvidence(
	doc: Pick<
		ProviderDocumentRecord,
		| "providerId"
		| "type"
		| "typeLabel"
		| "definitionVersionId"
		| "definition"
		| "subjectType"
		| "subjectReference"
		| "scopes"
	>
): EvidenceClassification {
	const definition = doc.definition
	const label = definition?.label ?? doc.typeLabel
	const unresolved = (reason: string): EvidenceClassification => ({
		group: "unclassified",
		area: null,
		label,
		basis: "unresolved",
		reason,
	})
	const contextual = (doc.scopes ?? []).some(
		(scope) =>
			(scope.scopeType === "product" && Boolean(scope.productId)) ||
			(scope.scopeType === "resource" && Boolean(scope.resourceId)) ||
			(scope.scopeType === "territory" && Boolean(scope.territoryCode)) ||
			(scope.scopeType === "activity" && Boolean(scope.activityClass))
	)
	const holderSubject =
		(["provider", "legal_entity"].includes(doc.subjectType ?? "provider") &&
			(!doc.subjectReference || doc.subjectReference === doc.providerId)) ||
		(doc.subjectType === "person" && doc.subjectReference === doc.providerId)
	if (definition) {
		if (definition.id !== doc.definitionVersionId) return unresolved("definition_mismatch")
		const capture = documentCaptureSchema.safeParse(definition.capture)
		if (!capture.success) return unresolved("definition_capture_invalid")
		if (!capture.data.allowedSubjectTypes.includes(doc.subjectType))
			return unresolved("subject_not_allowed")
		const type = definedUploadType(definition)
		if (type === undefined) return unresolved("definition_family_mismatch")
		if (type && type !== doc.type) return unresolved("definition_type_mismatch")
		const area = type ? accountAreas[type] : null
		if (area) {
			if (!holderSubject) return unresolved("holder_subject_unresolved")
			return { group: "business", area, label, basis: "definition", reason: null }
		}
		if (
			(type && operationalTypes.has(type)) ||
			capture.data.requiredScopes.length ||
			contextual ||
			["resource", "third_party"].includes(doc.subjectType)
		)
			return { group: "experience", area: null, label, basis: "definition", reason: null }
		if (holderSubject && ["identity", "fiscal"].includes(definition.family))
			return {
				group: "business",
				area:
					definition.family === "fiscal"
						? "fiscal"
						: doc.subjectType === "person"
							? "identity"
							: "business",
				label,
				basis: "definition",
				reason: null,
			}
		return unresolved("definition_purpose_unresolved")
	}
	if (doc.definitionVersionId) return unresolved("definition_unavailable")
	const area = accountAreas[doc.type]
	if (area && holderSubject && !contextual)
		return { group: "business", area, label, basis: "legacy", reason: null }
	if (operationalTypes.has(doc.type))
		return { group: "experience", area: null, label, basis: "legacy", reason: null }
	if (contextual) return { group: "experience", area: null, label, basis: "scope", reason: null }
	return unresolved("legacy_purpose_unresolved")
}

export function definitionAccountArea(
	definition: Pick<EvidenceDefinition, "key" | "family">,
	holderType: string | null
): EvidenceArea | null {
	const type = definedUploadType(definition)
	if (type === undefined) return null
	if (type) return accountAreas[type] ?? null
	return definition.family === "fiscal"
		? "fiscal"
		: definition.family === "identity"
			? holderType === "persona_natural"
				? "identity"
				: "business"
			: null
}

/** A provider/holder requirement is managed once in business verification. */
export function policyEvidencePlacement(
	requirement: Pick<CommercialPolicyRequirement, "condition" | "documentAcceptance">,
	definitions: readonly Pick<EvidenceDefinition, "id" | "key" | "family">[],
	holderType: string | null
) {
	if (
		requirement.condition?.evidenceScope !== "provider" ||
		requirement.condition.evidenceSubjectSelector !== "holder"
	)
		return { group: "experience", area: null } as const
	const ids = [
		...new Set(
			requirement.documentAcceptance?.alternatives.flatMap((alternative) =>
				alternative.allOf.map((part) => part.definitionVersionId)
			) ?? []
		),
	]
	const matched = definitions.filter((definition) => ids.includes(definition.id))
	const areas = new Set(matched.map((definition) => definitionAccountArea(definition, holderType)))
	const area = areas.size === 1 ? [...areas][0] : null
	if (!ids.length || matched.length !== ids.length || !area)
		return { group: "unclassified", area: null } as const
	return { group: "business", area } as const
}

/** Review and validity are separate from applicability to a particular experience. */
export function presentEvidenceReview(
	doc: Pick<ProviderDocumentRecord, "status" | "expiresAt">,
	at = new Date()
) {
	const expired = doc.status !== "superseded" && isProviderDocumentExpired(doc.expiresAt, at)
	return {
		state: doc.status === "superseded" ? "superseded" : expired ? "expired" : doc.status,
		label:
			doc.status === "superseded"
				? "Reemplazado"
				: expired
					? "Vencido"
					: doc.status === "verified"
						? "Verificado"
						: doc.status === "rejected"
							? "Rechazado"
							: "Enviado",
		tone:
			expired || doc.status === "rejected"
				? "error"
				: doc.status === "verified"
					? "success"
					: "neutral",
	} as const
}
