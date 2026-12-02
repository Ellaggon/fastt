const mappings = {
	"bo.holder.personal_identity": { family: "identity", type: "government_id" },
	"bo.holder.entity_existence": { family: "identity", type: "business_registration" },
	"bo.holder.entity_representation": { family: "identity", type: "business_registration" },
	"bo.holder.tax_registration": { family: "fiscal", type: "tax_document" },
	"bo.tour.operator_authorization": { family: "tourism", type: "operating_license" },
	"bo.tour.guide_credential": { family: "operational_resources", type: "guide_credential" },
	"bo.tour.route_applicability_review": { family: "regulated_place", type: "route_review" },
	"bo.tour.operational_safety": { family: "platform_standards", type: "safety_protocol" },
	"bo.tour.liability_insurance": { family: "platform_standards", type: "insurance" },
} as const

/** A transport type is not evidence equivalence: the exact definition remains mandatory. */
export function definedUploadType(definition: { key?: string; family: string }) {
	const mapping = mappings[definition.key as keyof typeof mappings]
	if (!mapping) return null
	return mapping.family === definition.family ? mapping.type : undefined
}
