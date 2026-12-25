import { tourComplianceActivityClasses } from "@/shared/domain/tour-operation"
import { assertDocumentPipelineEnabled } from "@/lib/documents/activation"
import { documentIntegrity } from "@/lib/documents/object-integrity"
import { documentSubmissionId } from "@/lib/documents/upload-contract"
import { registerDocumentWithRetry } from "@/lib/documents/registration-retry"
import {
	commandPayloadHash,
	reserveCommandIdempotency,
	lockCommandIdempotency,
	completeCommandIdempotency,
	failCommandIdempotency,
	normalizeCommandIdempotencyKey,
} from "@/lib/commands/command-idempotency"
import { readPublishedDocumentDefinition } from "@/lib/documents/document-definitions"
import { validateDocumentCapture } from "@/shared/domain/document-definition"
import { definedUploadType } from "@/lib/documents/definition-upload-type"
import {
	isPersonalHolderDefinition,
	isNationalPersonalHolderSubject,
} from "@/lib/documents/holder-evidence-subject"
import { validateCoverageReviewNotes } from "@/lib/documents/coverage-review"
import { withPostgresTransaction } from "@/shared/infrastructure/db/client"
import {
	assertOperatingPlaces,
	resolveOperatingPlaceAliases,
} from "@/lib/tours/operating-geography"
import {
	allTerritoriesCovered,
	type TerritoryAncestors,
} from "@/shared/domain/territorial-coverage"
import {
	first,
	and,
	db,
	desc,
	eq,
	gte,
	inArray,
	lt,
	ne,
	Booking,
	Product,
	ProviderDocument,
	ProviderHolderProfile,
	DocumentDefinition,
	DocumentDefinitionVersion,
	ProviderDocumentInspection,
	ProviderDocumentProcessingJob,
	ProviderDocumentScope,
	GeoPlace,
	ProviderUser,
	RatePlan,
	TourResourceAssignment,
	TourOperationalResource,
	Variant,
} from "@/shared/infrastructure/db/compat"

import { inferSettingsRiskLevel, writeProviderAuditLog } from "@/lib/provider-audit"
import { completeComplianceAssignment } from "@/lib/provider-compliance-ops"
import {
	allowLegacyLocalDocumentUrls,
	assertAllowedProviderDocumentUrl,
	isR2DocumentStorageConfigured,
	inspectProviderDocumentPreview,
	uploadProviderDocumentObject,
	buildProviderDocumentObjectKey,
	toProviderDocumentFileRef,
} from "@/lib/provider-document-storage"
import { providerRepository } from "@/container"
import { resolveProviderPermissions } from "@/lib/provider-permissions"
import { resolveProviderRejectCategory } from "@/lib/provider-reject-categories"
import { routes } from "@/lib/routes"
import { isProviderDocumentExpired } from "@/lib/provider-document-validity"

export { isProviderDocumentExpired } from "@/lib/provider-document-validity"

/** Deep-link into Verificación fiscal NIT field (owner of taxpayer ID in trust flow). */
export const FISCAL_NIT_HREF = `${routes.providerSettingsVerificationFiscal()}#businessRegistrationNumber`

/**
 * Provider compliance documents.
 *
 * Aligned with Airbnb KYC / business verification and Expedia lodging onboarding:
 * - government ID for identity
 * - business registration for commercial hosts
 * - tax documents for payout / withholding readiness
 * - ownership / operating license / address proof when requested for property or payouts
 *
 * Source of truth: ProviderDocument
 * Derived consumer: provider-governance documents readiness
 */
export type ProviderDocumentType =
	| "government_id"
	| "business_registration"
	| "tax_document"
	| "ownership_proof"
	| "operating_license"
	| "insurance"
	| "address_proof"
	| "guide_credential"
	| "route_review"
	| "safety_protocol"

export type ProviderDocumentStatus = "pending" | "verified" | "rejected" | "superseded"
export type ProviderDocumentSubjectType =
	| "provider"
	| "legal_entity"
	| "person"
	| "resource"
	| "third_party"
export type ProviderDocumentActivityClass = (typeof tourComplianceActivityClasses)[number]
export type ProviderDocumentScopeRecord = {
	id: string
	scopeType: "product" | "resource" | "territory" | "activity"
	productId: string | null
	resourceId: string | null
	territoryCode: string | null
	territoryLabel: string | null
	activityClass: ProviderDocumentActivityClass | null
}
export type ProviderDocumentEvidenceInput = {
	issuer?: unknown
	issuedAt?: unknown
	expiresAt?: unknown
	subjectType?: unknown
	subjectReference?: unknown
	productIds?: unknown
	resourceIds?: unknown
	territories?: unknown
	activityClasses?: unknown
	requireOperationScope?: unknown
}

export type ProviderDocumentRecord = {
	definition?: import("./documents/evidence-classification").EvidenceDefinition | null
	technicalInspection?: import("./documents/inspection-presentation").DocumentTechnicalState | null
	id: string
	definitionVersionId?: string | null
	replacesDocumentId?: string | null
	providerId: string
	type: ProviderDocumentType
	typeLabel: string
	status: ProviderDocumentStatus
	statusLabel: string
	tone: "neutral" | "success" | "warning" | "error" | "info"
	fileUrl: string | null
	fileName: string | null
	mimeType: string | null
	sizeBytes: number | null
	submissionNotes: string | null
	issuer: string | null
	issuedAt: Date | null
	expiresAt: Date | null
	subjectType: ProviderDocumentSubjectType
	subjectReference: string | null
	scopes: ProviderDocumentScopeRecord[]
	reviewNotes: string | null
	reviewedAt: Date | null
	reviewedBy: string | null
	createdAt: Date | null
	updatedAt: Date | null
}

export const requiredKycDocumentTypes = [
	"government_id",
	"business_registration",
	"tax_document",
] as const satisfies ReadonlyArray<ProviderDocumentType>

export type RequiredKycDocumentType = (typeof requiredKycDocumentTypes)[number]

/**
 * When Fiscalidad already has a verified NIT/TIN, the tax_document upload is not required.
 */
export function isTaxDocumentSatisfiedByFiscal(params: {
	businessRegistrationNumber?: string | null
	fiscalStatus?: string | null
}): boolean {
	const nit = String(params.businessRegistrationNumber ?? "").trim()
	return (
		Boolean(nit) &&
		String(params.fiscalStatus ?? "")
			.trim()
			.toLowerCase() === "verified"
	)
}

export function evaluateRequiredKycDocumentsComplete(
	documents: Array<{ type: string; status: string; expiresAt?: Date | null }>,
	options?: {
		taxDocumentSatisfiedByFiscal?: boolean
		/** Subset resolved for this account. Omitted means the historical three types. */
		requiredTypes?: readonly RequiredKycDocumentType[]
	}
): {
	complete: boolean
	verifiedRequiredTypes: RequiredKycDocumentType[]
	missingRequiredTypes: RequiredKycDocumentType[]
} {
	const required = options?.requiredTypes ?? requiredKycDocumentTypes
	const verifiedTypes = new Set(
		documents
			.filter((row) => row.status === "verified" && !isProviderDocumentExpired(row.expiresAt))
			.map((row) => String(row.type))
	)
	if (options?.taxDocumentSatisfiedByFiscal) {
		verifiedTypes.add("tax_document")
	}
	const verifiedRequiredTypes = required.filter((type) => verifiedTypes.has(type))
	const missingRequiredTypes = required.filter((type) => !verifiedTypes.has(type))
	return {
		complete: missingRequiredTypes.length === 0,
		verifiedRequiredTypes,
		missingRequiredTypes,
	}
}

export const providerDocumentTypes: Array<{
	value: ProviderDocumentType
	label: string
	description: string
}> = [
	{
		value: "government_id",
		label: "Documento de identidad",
		description: "Pasaporte, cédula o licencia emitida por el gobierno.",
	},
	{
		value: "business_registration",
		label: "Registro mercantil",
		description: "Documento de constitución o registro de la empresa.",
	},
	{
		value: "tax_document",
		label: "Documento fiscal",
		description: "NIT/TIN vive en Fiscalidad. Aquí solo adjuntas constancia si te la pedimos.",
	},
	{
		value: "ownership_proof",
		label: "Prueba de propiedad",
		description: "Escritura, contrato o autorización de operación del inmueble.",
	},
	{
		value: "operating_license",
		label: "Licencia de operación",
		description: "Permiso municipal, turístico u otra licencia operativa.",
	},
	{
		value: "insurance",
		label: "Seguro de responsabilidad",
		description:
			"Póliza vigente para actividades, pasajeros, vehículos o guías cuando corresponda.",
	},
	{
		value: "address_proof",
		label: "Comprobante de domicilio",
		description: "Factura de servicios u otro respaldo de dirección (payouts).",
	},
	{
		value: "guide_credential",
		label: "Credencial personal del guía",
		description:
			"Credencial del guía declarado, sujeta a revisión de identidad, alcance y vigencia.",
	},
	{
		value: "route_review",
		label: "Revisión de permisos del itinerario",
		description:
			"Respaldo de la revisión de permisos y aplicabilidad del recorrido; no equivale a un permiso.",
	},
	{
		value: "safety_protocol",
		label: "Protocolo de seguridad y emergencias",
		description: "Protocolo correspondiente a la actividad y al recorrido declarados.",
	},
]

export function providerDocumentTypeForDefinition(definition: { key?: string; family: string }) {
	const mapped = definedUploadType(definition)
	if (mapped !== null) return mapped
	return providerDocumentTypes.find((type) => type.value === definition.family)?.value
}

export type ProviderKycSlotState = "missing" | "pending" | "verified" | "rejected"

export type ProviderKycFiscalBridgeMode = "enter_nit" | "linked" | "needs_constancia"

export type ProviderKycFiscalBridge = {
	mode: ProviderKycFiscalBridgeMode
	fiscalHref: string
	nitMasked: string | null
	fiscalStatus: string
	fiscalStatusLabel: string
	bureauMatchStatus: string | null
	bureauMatchLabel: string | null
	bureauNarrative: string | null
	title: string
	body: string
	ctaLabel: string
	/** Hide blind upload; optional constancia only when allowOptionalUpload. */
	suppressBlindUpload: boolean
	allowOptionalUpload: boolean
}

export type ProviderKycSlot = {
	technicalInspection?: ProviderDocumentRecord["technicalInspection"]
	type: RequiredKycDocumentType
	label: string
	description: string
	consequence: string
	captureExample: string
	state: ProviderKycSlotState
	stateLabel: string
	documentId: string | null
	fileName: string | null
	reviewedAt?: Date | null
	reviewNotes: string | null
	rejectCategoryLabel: string | null
	uploadHref: string
	/** V1.1: tax_document ↔ Fiscalidad bridge (null for other slots). */
	fiscalBridge: ProviderKycFiscalBridge | null
}

export type BuildKycFiscalInput = {
	businessRegistrationNumber?: string | null
	status?: string | null
	statusLabel?: string | null
	tinBureau?: {
		matchStatus?: string | null
		matchLabel?: string | null
		hostNarrative?: string | null
		message?: string | null
	} | null
}

export function maskTaxpayerId(value: string | null | undefined): string | null {
	const raw = String(value ?? "").trim()
	if (!raw) return null
	const digits = raw.replace(/\s+/g, "")
	if (digits.length <= 4) return digits
	return `••••${digits.slice(-4)}`
}

/**
 * Bridge copy + flags for tax_document when Fiscalidad owns the NIT.
 */
export function buildTaxDocumentFiscalBridge(
	fiscal: BuildKycFiscalInput | null | undefined
): ProviderKycFiscalBridge | null {
	if (!fiscal) {
		return {
			mode: "enter_nit",
			fiscalHref: FISCAL_NIT_HREF,
			nitMasked: null,
			fiscalStatus: "not_configured",
			fiscalStatusLabel: "No configurado",
			bureauMatchStatus: null,
			bureauMatchLabel: null,
			bureauNarrative: null,
			title: "El NIT/TIN se captura en Fiscalidad",
			body: "No subas un PDF a ciegas aquí. Primero guarda el NIT en registro fiscal; si te pedimos constancia, podrás adjuntarla después.",
			ctaLabel: "Ir a registrar NIT",
			suppressBlindUpload: true,
			allowOptionalUpload: false,
		}
	}

	const nit = String(fiscal.businessRegistrationNumber ?? "").trim()
	const status = String(fiscal.status ?? "not_configured")
		.trim()
		.toLowerCase()
	const statusLabel = String(fiscal.statusLabel ?? status).trim() || status
	const bureau = fiscal.tinBureau ?? null
	const bureauMatchStatus = bureau?.matchStatus ? String(bureau.matchStatus) : null
	const bureauMatchLabel = bureau?.matchLabel ? String(bureau.matchLabel) : null
	const bureauNarrative = String(bureau?.hostNarrative || bureau?.message || "").trim() || null
	const nitMasked = maskTaxpayerId(nit)

	if (!nit) {
		return {
			mode: "enter_nit",
			fiscalHref: FISCAL_NIT_HREF,
			nitMasked: null,
			fiscalStatus: status,
			fiscalStatusLabel: statusLabel,
			bureauMatchStatus,
			bureauMatchLabel,
			bureauNarrative,
			title: "Falta el NIT/TIN en Fiscalidad",
			body: "Fiscalidad es la dueña del número. Completa el registro allí; este slot no pide el mismo dato otra vez.",
			ctaLabel: "Completar NIT en fiscal",
			suppressBlindUpload: true,
			allowOptionalUpload: false,
		}
	}

	const needsConstancia =
		status === "requires_attention" ||
		bureauMatchStatus === "mismatch" ||
		bureauMatchStatus === "unavailable"

	if (needsConstancia) {
		return {
			mode: "needs_constancia",
			fiscalHref: FISCAL_NIT_HREF,
			nitMasked,
			fiscalStatus: status,
			fiscalStatusLabel: statusLabel,
			bureauMatchStatus,
			bureauMatchLabel,
			bureauNarrative,
			title: "NIT guardado — puede hacer falta constancia",
			body: "Revisa el estado en Fiscalidad. Adjunta constancia solo si te la pedimos o el bureau no pudo confirmar el match.",
			ctaLabel: "Ver registro fiscal",
			suppressBlindUpload: false,
			allowOptionalUpload: true,
		}
	}

	return {
		mode: "linked",
		fiscalHref: FISCAL_NIT_HREF,
		nitMasked,
		fiscalStatus: status,
		fiscalStatusLabel: statusLabel,
		bureauMatchStatus,
		bureauMatchLabel,
		bureauNarrative,
		title: "NIT/TIN ya está en Fiscalidad",
		body: "No hace falta subir el mismo número otra vez. Sigue el estado bureau y de revisión en registro fiscal.",
		ctaLabel: "Ver estado en fiscal",
		suppressBlindUpload: true,
		allowOptionalUpload: false,
	}
}

const kycSlotStateLabels: Record<ProviderKycSlotState, string> = {
	missing: "Falta",
	pending: "Enviado",
	verified: "Verificado",
	rejected: "Requiere cambios",
}

const kycSlotConsequences: Record<RequiredKycDocumentType, string> = {
	government_id:
		"Sin este documento no se completa el cumplimiento mínimo: la cuenta no puede publicarse con confianza.",
	business_registration:
		"Sin el registro mercantil no se puede completar la verificación comercial del proveedor.",
	tax_document:
		"Sin NIT/TIN verificado en Fiscalidad (o constancia si te la pedimos) no puedes liquidar cobros.",
}

/** Shared photo/file tips shown in the capture coach (legacy + coach base). */
export const kycCaptureSharedTips = [
	"Luz pareja; evita sombra o reflejo en el papel.",
	"Que se vean los cuatro bordes; sin recortes.",
	"Texto legible (nombres, fechas, NIT/número).",
	"PDF o foto nítida; máximo 12 MB.",
] as const

export type KycCaptureFrameKind = "id_card" | "registry_page" | "tax_certificate"

export type KycCaptureTip = {
	id: string
	/** Short chip label */
	label: string
	/** One-line coaching detail */
	detail: string
}

export type KycCaptureGuide = {
	frameKind: KycCaptureFrameKind
	frameLabel: string
	/** Visual tips unique to this document type */
	tips: KycCaptureTip[]
	example: string
	/** One-line job on the upload fold: what to attach, in which format. */
	actionLead: string
	/** Mobile-first coaching line */
	mobileHint: string
	acceptHint: string
	/** Prefer rear-camera shortcut on mobile (ID photos); PDF-first types stay false. */
	preferCameraCapture: boolean
}

/**
 * V2 capture polish — per-type visual tips + examples (no selfie vendor).
 */
export const kycCaptureGuideByType: Record<RequiredKycDocumentType, KycCaptureGuide> = {
	government_id: {
		frameKind: "id_card",
		frameLabel: "Cédula / pasaporte",
		tips: [
			{
				id: "edges",
				label: "Bordes",
				detail: "Los cuatro bordes del documento deben verse enteros.",
			},
			{
				id: "glare",
				label: "Sin brillo",
				detail: "Inclina un poco para evitar reflejo en el plástico.",
			},
			{
				id: "text",
				label: "Texto nítido",
				detail: "Nombre, número y fecha deben leerse sin zoom.",
			},
			{
				id: "sides",
				label: "Ambos lados",
				detail: "Si el reverso tiene datos, inclúyelo en el mismo PDF o segunda foto.",
			},
		],
		example:
			"Ejemplo: foto frontal de la cédula con los cuatro bordes visibles (ambos lados si aplica).",
		actionLead:
			"Aquí debes adjuntar un PDF o una foto de la cédula o pasaporte, con nombre y número legibles (ambos lados si aplica).",
		mobileHint:
			"En el móvil: usa la cámara trasera o elige una foto de la galería. Evita capturas desde otra pantalla.",
		acceptHint: "PDF o foto · máx. 12 MB",
		preferCameraCapture: true,
	},
	business_registration: {
		frameKind: "registry_page",
		frameLabel: "Registro mercantil",
		tips: [
			{
				id: "page",
				label: "Página clave",
				detail: "La hoja donde aparece razón social y número de registro.",
			},
			{
				id: "full",
				label: "Página completa",
				detail: "No recortes sellos ni márgenes oficiales.",
			},
			{
				id: "contrast",
				label: "Contraste",
				detail: "Fondo claro; evita sombra de la mano o el flash duro.",
			},
			{
				id: "multi",
				label: "Varias páginas",
				detail: "Si son varias hojas, un solo PDF ordenado es mejor que muchas fotos.",
			},
		],
		example: "Ejemplo: página del registro donde se lea la razón social y el número de registro.",
		actionLead:
			"Aquí debes adjuntar el PDF del registro mercantil o una foto de la página donde se lea la razón social y el número de registro.",
		mobileHint:
			"En el móvil: si tienes el PDF del registro, elígelo desde Archivos; si es papel, fotografía la página completa.",
		acceptHint: "PDF preferido · foto aceptada · máx. 12 MB",
		preferCameraCapture: false,
	},
	tax_document: {
		frameKind: "tax_certificate",
		frameLabel: "Constancia fiscal",
		tips: [
			{
				id: "nit",
				label: "NIT legible",
				detail: "El NIT/TIN debe verse completo, sin tapar con el dedo.",
			},
			{
				id: "name",
				label: "Razón social",
				detail: "Debe coincidir con la de Perfil / Fiscalidad.",
			},
			{
				id: "date",
				label: "Vigencia",
				detail: "Usa la versión vigente; evita constancias vencidas.",
			},
			{
				id: "only-if",
				label: "Solo si te la piden",
				detail: "El NIT vive en Fiscalidad; adjunta constancia solo cuando haga falta.",
			},
		],
		example: "Ejemplo: certificado o constancia con el NIT/TIN completo y legible.",
		actionLead:
			"Aquí debes adjuntar el PDF de la constancia fiscal o una foto donde se lea el NIT/TIN completo.",
		mobileHint: "En el móvil: prefiere el PDF oficial. Si fotografías, encuadra el sello y el NIT.",
		acceptHint: "PDF preferido · foto aceptada · máx. 12 MB",
		preferCameraCapture: false,
	},
}

export const kycCaptureExampleByType: Record<RequiredKycDocumentType, string> = {
	government_id: kycCaptureGuideByType.government_id.example,
	business_registration: kycCaptureGuideByType.business_registration.example,
	tax_document: kycCaptureGuideByType.tax_document.example,
}

export function getKycCaptureGuide(type: string): KycCaptureGuide {
	const key = String(type ?? "").trim() as RequiredKycDocumentType
	return kycCaptureGuideByType[key] ?? kycCaptureGuideByType.government_id
}

/**
 * Parse KYC capture timing beacon payload (`ctaTarget`).
 * Example: `doc=government_id;ms=4200;file_to_submit_ms=800`
 */
export function parseKycCaptureTimingTarget(ctaTarget: unknown): {
	documentType: string | null
	durationMs: number | null
	fileToSubmitMs: number | null
} {
	const raw = String(ctaTarget ?? "").trim()
	if (!raw) return { documentType: null, durationMs: null, fileToSubmitMs: null }
	const parts = Object.fromEntries(
		raw
			.split(";")
			.map((part) => part.trim())
			.filter(Boolean)
			.map((part) => {
				const idx = part.indexOf("=")
				if (idx < 0) return [part, ""] as const
				return [part.slice(0, idx), part.slice(idx + 1)] as const
			})
	)
	const durationMs = Number(parts.ms)
	const fileToSubmitMs = Number(parts.file_to_submit_ms)
	return {
		documentType: parts.doc ? String(parts.doc).trim() || null : null,
		durationMs: Number.isFinite(durationMs) && durationMs >= 0 ? Math.round(durationMs) : null,
		fileToSubmitMs:
			Number.isFinite(fileToSubmitMs) && fileToSubmitMs >= 0 ? Math.round(fileToSubmitMs) : null,
	}
}

/**
 * Exactly one required slot owns the upload form (hard one-doc).
 * Priority: ?type= (if uploadable) → first rejected → first missing → none.
 * Bridged tax_document with suppressBlindUpload is not uploadable.
 */
export function resolveKycUploadFocusType(params: {
	slots: Array<{
		type: string
		state: string
		fiscalBridge?: ProviderKycFiscalBridge | null
	}>
	focusType?: string | null
}): string | null {
	const requested = String(params.focusType ?? "").trim()
	const uploadable = (slot: {
		type: string
		state: string
		fiscalBridge?: ProviderKycFiscalBridge | null
	}) => {
		if (slot.state === "rejected") return true
		if (slot.state !== "missing") return false
		const bridge = slot.fiscalBridge
		if (!bridge) return true
		if (bridge.allowOptionalUpload) return true
		if (bridge.suppressBlindUpload) return false
		return true
	}
	if (requested) {
		const match = params.slots.find((slot) => slot.type === requested)
		if (match && uploadable(match)) return match.type
		// Explicit ?type= that is bridged / not uploadable → no blind form.
		if (match) return null
	}
	return (
		params.slots.find((slot) => slot.state === "rejected" && uploadable(slot))?.type ??
		params.slots.find((slot) => slot.state === "missing" && uploadable(slot))?.type ??
		null
	)
}

function pickLatestDocumentForType(
	documents: ProviderDocumentRecord[],
	type: RequiredKycDocumentType
): ProviderDocumentRecord | null {
	const candidates = documents
		.filter((doc) => doc.type === type && doc.status !== "superseded")
		.sort((a, b) => {
			const rank = (status: string) =>
				status === "verified" ? 3 : status === "pending" ? 2 : status === "rejected" ? 1 : 0
			const byStatus = rank(b.status) - rank(a.status)
			if (byStatus !== 0) return byStatus
			const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0
			const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0
			return bTime - aTime
		})
	return candidates[0] ?? null
}

/**
 * Provider-facing KYC minimum set as three slots (missing / pending / verified / rejected).
 * tax_document bridges to Fiscalidad when NIT exists (V1.1).
 */
export function buildRequiredKycSlots(params: {
	documents: ProviderDocumentRecord[]
	uploadBasePath?: string
	taxFiscal?: BuildKycFiscalInput | null
	/** Subset resolved for this account. Omitted means the historical three slots. */
	types?: readonly RequiredKycDocumentType[]
}): ProviderKycSlot[] {
	const base = String(params.uploadBasePath ?? "/provider/settings/verification").trim()
	const taxBridge = buildTaxDocumentFiscalBridge(params.taxFiscal ?? null)
	const types = params.types ?? requiredKycDocumentTypes

	return types.map((type) => {
		const meta = providerDocumentTypes.find((item) => item.value === type)
		const document = pickLatestDocumentForType(params.documents, type)
		const fiscalBridge = type === "tax_document" ? taxBridge : null

		let state: ProviderKycSlotState =
			document?.status === "verified"
				? "verified"
				: document?.status === "pending"
					? "pending"
					: document?.status === "rejected"
						? "rejected"
						: "missing"

		// Bridge-driven state when there is no uploaded tax_document yet.
		if (type === "tax_document" && !document && fiscalBridge) {
			if (fiscalBridge.mode === "linked") {
				const fiscalStatus = fiscalBridge.fiscalStatus
				if (fiscalStatus === "verified") state = "verified"
				else if (fiscalStatus === "pending") state = "pending"
				else if (fiscalStatus === "requires_attention") state = "rejected"
				else state = "pending"
			} else if (fiscalBridge.mode === "needs_constancia") {
				state = "rejected"
			}
			// enter_nit stays "missing" — CTA to Fiscal, not blind upload
		}

		const uploadHref = `${base}?type=${encodeURIComponent(type)}#kyc-slot-${type}`
		const rejectCategoryLabel =
			state === "rejected" && document
				? resolveProviderRejectCategory(document?.reviewNotes, "documents").label
				: null
		return {
			type,
			label: meta?.label ?? type,
			description: meta?.description ?? "",
			consequence: kycSlotConsequences[type],
			captureExample: kycCaptureExampleByType[type],
			state,
			stateLabel: kycSlotStateLabels[state],
			documentId: document?.id ?? null,
			technicalInspection: document?.technicalInspection ?? null,
			fileName: document?.fileName ?? null,
			reviewedAt: document?.reviewedAt ?? null,
			reviewNotes: state === "rejected" ? String(document?.reviewNotes ?? "").trim() || null : null,
			rejectCategoryLabel,
			uploadHref,
			fiscalBridge,
		}
	})
}

const statusMeta: Record<
	ProviderDocumentStatus,
	{ label: string; tone: ProviderDocumentRecord["tone"] }
> = {
	pending: { label: "Enviado", tone: "warning" },
	verified: { label: "Verificado", tone: "success" },
	rejected: { label: "Requiere cambios", tone: "error" },
	superseded: { label: "Reemplazado", tone: "neutral" },
}

const allowedMimeTypes = new Set([
	"application/pdf",
	"image/jpeg",
	"image/png",
	"image/webp",
	"image/heic",
	"image/heif",
])

const maxFileBytes = 12 * 1024 * 1024

const extensionMimeTypes: Record<string, string> = {
	pdf: "application/pdf",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	png: "image/png",
	webp: "image/webp",
	heic: "image/heic",
	heif: "image/heif",
}

/** Browsers (esp. macOS) often send empty File.type for PDFs — infer from name. */
export function inferDocumentMimeType(params: {
	mimeType?: string | null
	fileName?: string | null
}): string | null {
	const raw = String(params.mimeType ?? "")
		.trim()
		.toLowerCase()
	if (raw && allowedMimeTypes.has(raw)) return raw
	// Some browsers send application/x-pdf / octet-stream for PDFs
	if (raw === "application/x-pdf" || raw === "application/acrobat") return "application/pdf"
	const name = String(params.fileName ?? "")
		.trim()
		.toLowerCase()
	const ext = name.includes(".") ? name.split(".").pop() || "" : ""
	const inferred = extensionMimeTypes[ext] ?? null
	if (inferred) return inferred
	if (raw === "application/octet-stream" && ext === "pdf") return "application/pdf"
	return raw && allowedMimeTypes.has(raw) ? raw : null
}

function asDocumentType(value: unknown): ProviderDocumentType | null {
	const raw = String(value ?? "").trim()
	return providerDocumentTypes.some((item) => item.value === raw)
		? (raw as ProviderDocumentType)
		: null
}

function asDocumentStatus(value: unknown): ProviderDocumentStatus {
	const raw = String(value ?? "pending").trim()
	if (raw === "verified" || raw === "rejected" || raw === "superseded" || raw === "pending") {
		return raw
	}
	return "pending"
}

const subjectTypes = new Set<ProviderDocumentSubjectType>([
	"provider",
	"legal_entity",
	"person",
	"resource",
	"third_party",
])
const activityClasses = new Set<ProviderDocumentActivityClass>(tourComplianceActivityClasses)

function boundedText(value: unknown, maximum: number): string | null {
	const text = String(value ?? "").trim()
	return text && text.length <= maximum ? text : null
}

function isoDate(value: unknown, boundary: "start" | "end" = "start"): Date | null {
	const raw = String(value ?? "").trim()
	if (!raw) return null
	if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
		const date = new Date(`${raw}T${boundary === "end" ? "23:59:59.999" : "00:00:00.000"}Z`)
		return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw ? null : date
	}
	const date = new Date(raw)
	return Number.isNaN(date.getTime()) ? null : date
}

function stringList(value: unknown, maximum: number): string[] {
	const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\n,]/) : []
	return [
		...new Set(
			list.map((item) => boundedText(item, 160)).filter((item): item is string => Boolean(item))
		),
	].slice(0, maximum)
}

/** Validates evidence semantics before a document can be stored or linked to an offer. */
export function parseProviderDocumentEvidence(
	input: ProviderDocumentEvidenceInput | null | undefined
) {
	const raw = input && typeof input === "object" ? input : {}
	const subjectRaw = String((raw as any).subjectType ?? "").trim()
	const subjectCandidate = boundedText(subjectRaw, 40) as ProviderDocumentSubjectType | null
	if (subjectRaw && !subjectCandidate) throw new Error("invalid_document_subject")
	if (subjectCandidate && !subjectTypes.has(subjectCandidate))
		throw new Error("invalid_document_subject")
	const subjectType = subjectCandidate ?? "provider"
	const issuedAt = isoDate((raw as any).issuedAt)
	const expiresAt = isoDate((raw as any).expiresAt, "end")
	if ((raw as any).issuedAt && !issuedAt) throw new Error("invalid_document_issued_at")
	if ((raw as any).expiresAt && !expiresAt) throw new Error("invalid_document_expires_at")
	if (issuedAt && expiresAt && expiresAt <= issuedAt)
		throw new Error("invalid_document_validity_range")
	const territoriesRaw: unknown[] = Array.isArray((raw as any).territories)
		? ((raw as any).territories as unknown[])
		: []
	if (territoriesRaw.length > 100) throw new Error("invalid_document_territory")
	const territories = territoriesRaw.map((item) => {
		if (!item || typeof item !== "object") throw new Error("invalid_document_territory")
		const code = boundedText((item as any).code, 200)
		const label = boundedText((item as any).label, 160)
		if (!code) throw new Error("invalid_document_territory")
		return { code, label }
	})
	const classes = stringList((raw as any).activityClasses, 12)
	if (
		classes.some(
			(item) => item === "water_air" || !activityClasses.has(item as ProviderDocumentActivityClass)
		)
	)
		throw new Error("invalid_document_activity_class")
	const parsed = {
		issuer: boundedText((raw as any).issuer, 240),
		issuedAt,
		expiresAt,
		subjectType,
		subjectReference: boundedText((raw as any).subjectReference, 240),
		productIds: stringList((raw as any).productIds, 50),
		resourceIds: stringList((raw as any).resourceIds, 50),
		territories,
		activityClasses: classes as ProviderDocumentActivityClass[],
	}
	if (
		(raw as any).requireOperationScope &&
		parsed.productIds.length +
			parsed.resourceIds.length +
			parsed.territories.length +
			parsed.activityClasses.length ===
			0
	) {
		throw new Error("document_scope_required")
	}
	return parsed
}

/**
 * Applies the requirement-specific submission contract before a file is stored.
 * The API resolves these constraints from the provider's active verification
 * requirements, so browser controls and direct requests share the same gate.
 */
export function validateProviderDocumentEvidence(
	input: ProviderDocumentEvidenceInput | null | undefined,
	constraints: {
		requireProductScope?: boolean
		requireSubjectReference?: boolean
		allowedSubjectTypes?: readonly ProviderDocumentSubjectType[]
	} = {}
) {
	const evidence = parseProviderDocumentEvidence(input)
	if (constraints.requireProductScope && evidence.productIds.length === 0) {
		throw new Error("document_product_scope_required")
	}
	if (constraints.requireSubjectReference && !evidence.subjectReference) {
		throw new Error("document_subject_reference_required")
	}
	if (
		constraints.allowedSubjectTypes?.length &&
		!constraints.allowedSubjectTypes.includes(evidence.subjectType)
	) {
		throw new Error("document_subject_type_invalid")
	}
	return evidence
}

/**
 * Resolves recorded evidence conservatively. Every scope dimension present on a
 * document must match the requested operation; an expired document never applies.
 */
export function documentAppliesToOperation(
	document: Pick<ProviderDocumentRecord, "expiresAt" | "subjectReference" | "scopes">,
	context: {
		at?: Date
		productId?: string | null
		resourceId?: string | null
		territoryCodes?: string[]
		territoryAncestors?: TerritoryAncestors
		activityClasses?: ProviderDocumentActivityClass[]
		subjectReferences?: string[]
	}
): boolean {
	const at = context.at ?? new Date()
	if (isProviderDocumentExpired(document.expiresAt, at)) return false
	if (
		document.subjectReference &&
		context.subjectReferences?.length &&
		!context.subjectReferences.includes(document.subjectReference)
	)
		return false
	const byType = new Map<string, ProviderDocumentScopeRecord[]>()
	for (const scope of document.scopes) {
		const group = byType.get(scope.scopeType) ?? []
		group.push(scope)
		byType.set(scope.scopeType, group)
	}
	const products = byType.get("product") ?? []
	if (products.length && !products.some((scope) => scope.productId === context.productId))
		return false
	const resources = byType.get("resource") ?? []
	if (resources.length && !resources.some((scope) => scope.resourceId === context.resourceId))
		return false
	const territories = byType.get("territory") ?? []
	if (
		territories.length &&
		!allTerritoriesCovered(
			context.territoryCodes ?? [],
			territories.map((scope) => String(scope.territoryCode ?? "")),
			context.territoryAncestors
		)
	)
		return false
	const activities = byType.get("activity") ?? []
	if (
		activities.length &&
		!activities.some((scope) =>
			context.activityClasses?.includes(scope.activityClass as ProviderDocumentActivityClass)
		)
	)
		return false
	return true
}

function typeLabel(type: ProviderDocumentType) {
	return providerDocumentTypes.find((item) => item.value === type)?.label ?? type
}

function readMetadata(value: unknown): {
	fileName: string | null
	mimeType: string | null
	sizeBytes: number | null
	submissionNotes: string | null
} {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return { fileName: null, mimeType: null, sizeBytes: null, submissionNotes: null }
	}
	const raw = value as Record<string, unknown>
	return {
		fileName: typeof raw.fileName === "string" ? raw.fileName : null,
		mimeType: typeof raw.mimeType === "string" ? raw.mimeType : null,
		sizeBytes: typeof raw.sizeBytes === "number" ? raw.sizeBytes : null,
		submissionNotes: typeof raw.submissionNotes === "string" ? raw.submissionNotes : null,
	}
}

function mapRow(row: {
	id: string
	definitionVersionId?: string | null
	replacesDocumentId?: string | null
	providerId: string
	type: string
	status: string
	fileUrl: string | null
	metadataJson: unknown
	issuer?: string | null
	issuedAt?: Date | null
	expiresAt?: Date | null
	subjectType?: string | null
	subjectReference?: string | null
	scopes?: ProviderDocumentScopeRecord[]
	reviewNotes: string | null
	reviewedAt: Date | null
	reviewedBy: string | null
	createdAt: Date | null
	updatedAt: Date | null
}): ProviderDocumentRecord {
	const type = asDocumentType(row.type) ?? "business_registration"
	const status = asDocumentStatus(row.status)
	const meta = statusMeta[status]
	const metadata = readMetadata(row.metadataJson)
	return {
		id: row.id,
		definitionVersionId: row.definitionVersionId ?? null,
		replacesDocumentId: row.replacesDocumentId ?? null,
		providerId: row.providerId,
		type,
		typeLabel: typeLabel(type),
		status,
		statusLabel: meta.label,
		tone: meta.tone,
		fileUrl: row.fileUrl ?? null,
		fileName: metadata.fileName,
		mimeType: metadata.mimeType,
		sizeBytes: metadata.sizeBytes,
		submissionNotes: metadata.submissionNotes,
		issuer: row.issuer ?? null,
		issuedAt: row.issuedAt ?? null,
		expiresAt: row.expiresAt ?? null,
		subjectType: subjectTypes.has(row.subjectType as ProviderDocumentSubjectType)
			? (row.subjectType as ProviderDocumentSubjectType)
			: "provider",
		subjectReference: row.subjectReference ?? null,
		scopes: row.scopes ?? [],
		reviewNotes: row.reviewNotes ?? null,
		reviewedAt: row.reviewedAt ?? null,
		reviewedBy: row.reviewedBy ?? null,
		createdAt: row.createdAt ?? null,
		updatedAt: row.updatedAt ?? null,
	}
}

const documentColumns = {
	id: ProviderDocument.id,
	definitionVersionId: ProviderDocument.definitionVersionId,
	replacesDocumentId: ProviderDocument.replacesDocumentId,
	providerId: ProviderDocument.providerId,
	type: ProviderDocument.type,
	status: ProviderDocument.status,
	fileUrl: ProviderDocument.fileUrl,
	metadataJson: ProviderDocument.metadataJson,
	issuer: ProviderDocument.issuer,
	issuedAt: ProviderDocument.issuedAt,
	expiresAt: ProviderDocument.expiresAt,
	subjectType: ProviderDocument.subjectType,
	subjectReference: ProviderDocument.subjectReference,
	reviewNotes: ProviderDocument.reviewNotes,
	reviewedAt: ProviderDocument.reviewedAt,
	reviewedBy: ProviderDocument.reviewedBy,
	createdAt: ProviderDocument.createdAt,
	updatedAt: ProviderDocument.updatedAt,
}

type DocumentRow = Parameters<typeof mapRow>[0]

async function withDocumentScopes(rows: DocumentRow[]): Promise<ProviderDocumentRecord[]> {
	const ids = rows.map((row) => row.id)
	if (ids.length === 0) return []
	const definitionIds = [
		...new Set(
			rows.map((row) => row.definitionVersionId).filter((id): id is string => Boolean(id))
		),
	]
	const [definitions, inspections, scopes] = await Promise.all([
		definitionIds.length
			? db
					.select({
						id: DocumentDefinitionVersion.id,
						key: DocumentDefinition.key,
						label: DocumentDefinitionVersion.label,
						family: DocumentDefinitionVersion.family,
						capture: DocumentDefinitionVersion.captureJson,
					})
					.from(DocumentDefinitionVersion)
					.innerJoin(
						DocumentDefinition,
						eq(DocumentDefinition.id, DocumentDefinitionVersion.definitionId)
					)
					.where(inArray(DocumentDefinitionVersion.id, definitionIds))
			: [],
		db
			.select({
				documentId: ProviderDocumentInspection.documentId,
				processingState: ProviderDocumentInspection.processingState,
				structuralStatus: ProviderDocumentInspection.structuralStatus,
				malwareStatus: ProviderDocumentInspection.malwareStatus,
				tamperStatus: ProviderDocumentInspection.tamperStatus,
			})
			.from(ProviderDocumentInspection)
			.where(inArray(ProviderDocumentInspection.documentId, ids)),
		db
			.select({
				id: ProviderDocumentScope.id,
				documentId: ProviderDocumentScope.documentId,
				scopeType: ProviderDocumentScope.scopeType,
				productId: ProviderDocumentScope.productId,
				resourceId: ProviderDocumentScope.resourceId,
				territoryCode: ProviderDocumentScope.territoryCode,
				territoryLabel: GeoPlace.canonicalName,
				activityClass: ProviderDocumentScope.activityClass,
			})
			.from(ProviderDocumentScope)
			.leftJoin(GeoPlace, eq(GeoPlace.id, ProviderDocumentScope.territoryCode))
			.where(inArray(ProviderDocumentScope.documentId, ids)),
	])
	const inspectionByDocument = new Map(
		inspections.map((inspection) => [inspection.documentId, inspection])
	)
	const definitionById = new Map(definitions.map((definition) => [definition.id, definition]))
	const byDocument = new Map<string, ProviderDocumentScopeRecord[]>()
	for (const scope of scopes) {
		const list = byDocument.get(scope.documentId) ?? []
		list.push({
			id: scope.id,
			scopeType: scope.scopeType as ProviderDocumentScopeRecord["scopeType"],
			productId: scope.productId,
			resourceId: scope.resourceId,
			territoryCode: scope.territoryCode,
			territoryLabel: scope.territoryLabel,
			activityClass: activityClasses.has(scope.activityClass as ProviderDocumentActivityClass)
				? (scope.activityClass as ProviderDocumentActivityClass)
				: null,
		})
		byDocument.set(scope.documentId, list)
	}
	return rows.map((row) => {
		const document = mapRow({ ...row, scopes: byDocument.get(row.id) ?? [] })
		const definition = definitionById.get(row.definitionVersionId ?? "") ?? null
		return {
			...document,
			definition,
			typeLabel: definition?.label ?? document.typeLabel,
			technicalInspection: inspectionByDocument.get(row.id) ?? null,
		}
	})
}

async function getProviderRole(providerId: string, userId: string) {
	return (
		(await db
			.select({ role: ProviderUser.role, permissionsJson: ProviderUser.permissionsJson })
			.from(ProviderUser)
			.where(and(eq(ProviderUser.providerId, providerId), eq(ProviderUser.userId, userId)))
			.then(first)) ?? null
	)
}

export async function assertCanManageDocuments(providerId: string, userId: string) {
	// Align with session surface: sole members / no-owner staff get healed to owner.
	await providerRepository.healProviderUserRoleIfNeeded({ providerId, userId }).catch(() => null)

	const link = await getProviderRole(providerId, userId)
	const permissions = resolveProviderPermissions({
		role: link?.role,
		permissionsJson: link?.permissionsJson,
	})
	if (!permissions.canManageDocuments) {
		const error = new Error("forbidden")
		;(error as Error & { status?: number }).status = 403
		throw error
	}
	return { link, permissions }
}

export async function listProviderDocuments(providerId: string): Promise<ProviderDocumentRecord[]> {
	const rows = await db
		.select(documentColumns)
		.from(ProviderDocument)
		.where(eq(ProviderDocument.providerId, providerId))
		.orderBy(desc(ProviderDocument.createdAt), desc(ProviderDocument.id))
		.catch(() => [])
	return withDocumentScopes(rows)
}

/** Cross-provider pending queue for internal admin review console. */
export async function listPendingProviderDocumentsForAdmin(): Promise<ProviderDocumentRecord[]> {
	const rows = await db
		.select(documentColumns)
		.from(ProviderDocument)
		.where(eq(ProviderDocument.status, "pending"))
		.orderBy(desc(ProviderDocument.createdAt), desc(ProviderDocument.id))
		.catch(() => [])
	return withDocumentScopes(rows)
}

/** Verified evidence whose declared validity has ended. It remains historical evidence, never pending work. */
export async function listExpiredProviderDocumentsForAdmin(
	now = new Date()
): Promise<ProviderDocumentRecord[]> {
	const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
	const rows = await db
		.select(documentColumns)
		.from(ProviderDocument)
		.where(
			and(eq(ProviderDocument.status, "verified"), lt(ProviderDocument.expiresAt, startOfToday))
		)
		.orderBy(desc(ProviderDocument.expiresAt), desc(ProviderDocument.id))
		.catch(() => [])
	return withDocumentScopes(rows)
}

/**
 * Scope values come from a browser form, so they must be tied back to this
 * provider before we persist them. This prevents a direct request from
 * attaching a valid-looking document to somebody else's hotel or guide.
 */
export async function assertEvidenceScopeBelongsToProvider(
	providerId: string,
	evidence: ReturnType<typeof parseProviderDocumentEvidence>,
	expectedProductType?: "tour" | "hotel",
	definitionKey?: string
) {
	if (evidence.productIds.length) {
		const products = await db
			.select({ id: Product.id, productType: Product.productType })
			.from(Product)
			.where(and(eq(Product.providerId, providerId), inArray(Product.id, evidence.productIds)))
			.catch(() => [])
		if (
			products.length !== evidence.productIds.length ||
			(expectedProductType &&
				products.some((product) => product.productType !== expectedProductType))
		)
			throw new Error("document_scope_product_not_found")
	}
	if (evidence.resourceIds.length) {
		const resources = await db
			.select({ id: TourOperationalResource.id })
			.from(TourOperationalResource)
			.where(
				and(
					eq(TourOperationalResource.providerId, providerId),
					inArray(TourOperationalResource.id, evidence.resourceIds)
				)
			)
			.catch(() => [])
		if (resources.length !== evidence.resourceIds.length)
			throw new Error("document_scope_resource_not_found")
	}
	if (
		evidence.subjectReference &&
		(evidence.subjectType === "person" ||
			evidence.subjectType === "resource" ||
			evidence.subjectType === "third_party")
	) {
		if (evidence.subjectType === "person" && isPersonalHolderDefinition(definitionKey)) {
			const [holder] = await db
				.select({ holderType: ProviderHolderProfile.holderType })
				.from(ProviderHolderProfile)
				.where(eq(ProviderHolderProfile.providerId, providerId))
			if (
				!isNationalPersonalHolderSubject({
					definitionKey,
					subjectType: evidence.subjectType,
					subjectReference: evidence.subjectReference,
					providerId,
					holderType: holder?.holderType ?? null,
				})
			)
				throw new Error("document_subject_not_found")
			return
		}
		const subject = await db
			.select({ id: TourOperationalResource.id, type: TourOperationalResource.type })
			.from(TourOperationalResource)
			.where(
				and(
					eq(TourOperationalResource.providerId, providerId),
					eq(TourOperationalResource.id, evidence.subjectReference)
				)
			)
			.then(first)
			.catch(() => null)
		if (!subject) throw new Error("document_subject_not_found")
		if (evidence.subjectType === "third_party" && subject.type !== "service_operator")
			throw new Error("document_subject_not_found")
	}
}

export type DocumentExpiryOperationalImpact = {
	productIds: string[]
	futureAssignedDepartureCount: number
	upcomingConfirmedBookingCount: number
	scopeNeedsManualReview: boolean
	/** Historical reservations retain their booking/policy snapshots. */
	existingReservationsTreatment: "preserved_snapshot"
}

/** Read-only preview. Expiry can block new activity, never silently rewrites confirmed reservations. */
export async function assessExpiredDocumentOperationalImpact(params: {
	providerId: string
	document: Pick<ProviderDocumentRecord, "scopes">
	asOf?: Date
}): Promise<DocumentExpiryOperationalImpact> {
	const today = (params.asOf ?? new Date()).toISOString().slice(0, 10)
	const productIds = Array.from(
		new Set(
			params.document.scopes
				.filter((scope) => scope.scopeType === "product" && scope.productId)
				.map((scope) => String(scope.productId))
		)
	)
	if (!productIds.length) {
		return {
			productIds: [],
			futureAssignedDepartureCount: 0,
			upcomingConfirmedBookingCount: 0,
			scopeNeedsManualReview: true,
			existingReservationsTreatment: "preserved_snapshot",
		}
	}
	const [assignments, bookings] = await Promise.all([
		db
			.select({ id: TourResourceAssignment.id })
			.from(TourResourceAssignment)
			.innerJoin(Variant, eq(TourResourceAssignment.variantId, Variant.id))
			.where(
				and(
					eq(TourResourceAssignment.providerId, params.providerId),
					inArray(Variant.productId, productIds),
					gte(TourResourceAssignment.date, today)
				)
			)
			.catch(() => []),
		db
			.select({ id: Booking.id })
			.from(Booking)
			.innerJoin(RatePlan, eq(Booking.ratePlanId, RatePlan.id))
			.innerJoin(Variant, eq(RatePlan.variantId, Variant.id))
			.where(
				and(
					eq(Booking.providerId, params.providerId),
					eq(Booking.status, "confirmed"),
					inArray(Variant.productId, productIds),
					gte(Booking.checkInDate, today)
				)
			)
			.limit(101)
			.catch(() => []),
	])
	return {
		productIds,
		futureAssignedDepartureCount: assignments.length,
		upcomingConfirmedBookingCount: bookings.length,
		scopeNeedsManualReview: params.document.scopes.some((scope) => scope.scopeType !== "product"),
		existingReservationsTreatment: "preserved_snapshot",
	}
}

type SubmitProviderDocumentParams = {
	idempotencyKey?: string
	providerId: string
	actorUserId: string
	type: unknown
	definitionVersionId?: unknown
	fileUrl?: unknown
	fileName?: unknown
	mimeType?: unknown
	sizeBytes?: unknown
	submissionNotes?: unknown
	evidence?: ProviderDocumentEvidenceInput | null
	/** Requirement-specific evidence constraints resolved by the server route. */
	requireProductScope?: boolean
	requireSubjectReference?: boolean
	allowedSubjectTypes?: readonly ProviderDocumentSubjectType[]
	scopeProductType?: "tour" | "hotel"
	/** Replacements are explicit so a second licence never erases another scope. */
	replacesDocumentId?: unknown
	/** When set with R2 configured, uploads bytes and stores an r2: ref. */
	fileBytes?: Uint8Array | Buffer | null
	/** Internal route only: canonical object has been downloaded and verified by the server. */
	directUploadVerified?: boolean
}

export async function submitProviderDocument(params: SubmitProviderDocumentParams) {
	assertDocumentPipelineEnabled()
	await assertCanManageDocuments(params.providerId, params.actorUserId)
	const key = normalizeCommandIdempotencyKey(params.idempotencyKey ?? crypto.randomUUID())
	const scope = `provider.document.submit:${params.providerId}`
	const { fileBytes, ...input } = params
	delete input.idempotencyKey
	delete input.directUploadVerified
	const payload = JSON.parse(
		JSON.stringify({
			...input,
			integrity: fileBytes?.byteLength ? documentIntegrity(fileBytes, null) : null,
		})
	)
	const fingerprint = commandPayloadHash(payload)
	const id = documentSubmissionId(params.providerId, key)
	const readCommitted = async () => {
		const [row] = await db
			.select(documentColumns)
			.from(ProviderDocument)
			.where(eq(ProviderDocument.id, id))
		if (!row) return null
		if ((row.metadataJson as Record<string, unknown> | null)?.submissionFingerprint !== fingerprint)
			throw Object.assign(new Error("idempotency_key_reused_with_different_payload"), {
				status: 409,
			})
		return (await withDocumentScopes([row]))[0]!
	}
	const committed = await readCommitted()
	if (committed) return committed
	const requestId = crypto.randomUUID()
	let reservation
	try {
		reservation = await reserveCommandIdempotency({
			scope,
			key,
			payload,
			requestId,
			actorUserId: params.actorUserId,
			ttlMs: 5 * 60_000,
		})
	} catch (error) {
		if (
			error instanceof Error &&
			"code" in error &&
			error.code === "idempotency_key_reused_with_different_payload"
		)
			throw Object.assign(error, { status: 409 })
		throw error
	}
	if (reservation.kind === "in_progress")
		throw Object.assign(new Error("document_submission_in_progress"), { status: 409 })
	if (reservation.kind === "replay") {
		const document = await readCommitted()
		if (document) return document
		throw Object.assign(new Error("document_submission_unavailable"), { status: 503 })
	}
	try {
		return await submitProviderDocumentAttempt(params, {
			id,
			fingerprint,
			leaseId: reservation.id,
			requestId,
		})
	} catch (error) {
		// A lost COMMIT acknowledgement is not proof that PostgreSQL rolled back.
		const document = await readCommitted().catch(() => null)
		if (document) return document
		await failCommandIdempotency({ id: reservation.id, requestId }).catch(() => undefined)
		throw error
	}
}

async function submitProviderDocumentAttempt(
	params: SubmitProviderDocumentParams,
	submission: {
		id: string
		fingerprint: string
		leaseId: string
		requestId: string
	}
) {
	const type = asDocumentType(params.type)
	if (!type) {
		const error = new Error("invalid_document_type")
		;(error as Error & { status?: number }).status = 400
		throw error
	}

	const fileUrlRaw = String(params.fileUrl ?? "").trim()
	const fileName = String(params.fileName ?? "").trim() || null
	const mimeType = inferDocumentMimeType({
		mimeType: String(params.mimeType ?? "").trim() || null,
		fileName,
	})
	const sizeBytes =
		typeof params.sizeBytes === "number" && Number.isFinite(params.sizeBytes)
			? params.sizeBytes
			: Number(params.sizeBytes)
	const normalizedSize = Number.isFinite(sizeBytes) && sizeBytes > 0 ? Math.floor(sizeBytes) : null
	const uploadIntegrity = params.fileBytes?.byteLength
		? documentIntegrity(params.fileBytes, mimeType)
		: null
	const submissionNotes = String(params.submissionNotes ?? "").trim() || null
	const evidence = validateProviderDocumentEvidence(
		{
			...params.evidence,
			requireOperationScope: [
				"ownership_proof",
				"operating_license",
				"insurance",
				"guide_credential",
				"route_review",
				"safety_protocol",
			].includes(type),
		},
		{
			requireProductScope: params.requireProductScope,
			requireSubjectReference: params.requireSubjectReference,
			allowedSubjectTypes: params.allowedSubjectTypes,
		}
	)
	if (evidence.territories.length) {
		const canonicalIds = await resolveOperatingPlaceAliases(
			evidence.territories.map((territory) => territory.code)
		)
		evidence.territories = evidence.territories.map((territory, index) => ({
			...territory,
			code: canonicalIds[index],
		}))
	}
	const definitionVersionId = String(params.definitionVersionId ?? "").trim() || null
	const definition = definitionVersionId
		? await readPublishedDocumentDefinition(definitionVersionId)
		: null
	await assertEvidenceScopeBelongsToProvider(
		params.providerId,
		evidence,
		params.scopeProductType,
		definition?.key
	)
	if (definition) {
		if (providerDocumentTypeForDefinition(definition) !== type)
			throw Object.assign(new Error("document_family_mismatch"), { status: 422 })
		validateDocumentCapture(definition.capture, {
			...evidence,
			scopeTypes: [
				...(evidence.productIds.length ? ["product"] : []),
				...(evidence.resourceIds.length ? ["resource"] : []),
				...(evidence.territories.length ? ["territory"] : []),
				...(evidence.activityClasses.length ? ["activity"] : []),
			],
		})
	}
	if (evidence.territories.length) {
		const places = await assertOperatingPlaces(
			evidence.territories.map((territory) => territory.code)
		)
		for (const territory of evidence.territories) {
			const place = places.find((place) => place.id === territory.code)!
			territory.label = `${place.name} · ${place.country}`
		}
	}
	const replacesDocumentId = String(params.replacesDocumentId ?? "").trim() || null
	const hasBytes = Boolean(params.fileBytes && params.fileBytes.byteLength > 0)
	if (!hasBytes && !allowLegacyLocalDocumentUrls()) {
		throw Object.assign(new Error("document_file_required"), { status: 400 })
	}

	if (!fileUrlRaw && !fileName && !hasBytes) {
		const error = new Error("document_file_required")
		;(error as Error & { status?: number }).status = 400
		throw error
	}

	if (mimeType && !allowedMimeTypes.has(mimeType)) {
		const error = new Error("unsupported_mime_type")
		;(error as Error & { status?: number }).status = 400
		throw error
	}

	if ((uploadIntegrity?.byteSize ?? normalizedSize ?? 0) > maxFileBytes) {
		const error = new Error("file_too_large")
		;(error as Error & { status?: number }).status = 400
		throw error
	}

	const now = new Date()
	const id = submission.id

	const [ownedProducts, ownedResources] = await Promise.all([
		evidence.productIds.length
			? db
					.select({ id: Product.id })
					.from(Product)
					.where(
						and(eq(Product.providerId, params.providerId), inArray(Product.id, evidence.productIds))
					)
			: Promise.resolve([]),
		evidence.resourceIds.length
			? db
					.select({ id: TourOperationalResource.id })
					.from(TourOperationalResource)
					.where(
						and(
							eq(TourOperationalResource.providerId, params.providerId),
							inArray(TourOperationalResource.id, evidence.resourceIds)
						)
					)
			: Promise.resolve([]),
	])
	if (
		ownedProducts.length !== evidence.productIds.length ||
		ownedResources.length !== evidence.resourceIds.length
	) {
		const error = new Error("document_scope_not_owned")
		;(error as Error & { status?: number }).status = 403
		throw error
	}

	const replacement = replacesDocumentId
		? await db
				.select({
					id: ProviderDocument.id,
					type: ProviderDocument.type,
					status: ProviderDocument.status,
					expiresAt: ProviderDocument.expiresAt,
					subjectType: ProviderDocument.subjectType,
					subjectReference: ProviderDocument.subjectReference,
					definitionVersionId: ProviderDocument.definitionVersionId,
				})
				.from(ProviderDocument)
				.where(
					and(
						eq(ProviderDocument.id, replacesDocumentId),
						eq(ProviderDocument.providerId, params.providerId)
					)
				)
				.then(first)
		: null
	if (
		replacesDocumentId &&
		(!replacement ||
			replacement.type !== type ||
			replacement.status === "superseded" ||
			replacement.subjectType !== evidence.subjectType ||
			replacement.subjectReference !== evidence.subjectReference ||
			replacement.definitionVersionId !== definitionVersionId)
	) {
		const error = new Error("invalid_document_replacement")
		;(error as Error & { status?: number }).status = 409
		throw error
	}

	let fileUrl = fileUrlRaw
	if (hasBytes) {
		if (!fileName) throw Object.assign(new Error("document_file_meta_required"), { status: 400 })
		if (params.directUploadVerified && isR2DocumentStorageConfigured()) {
			fileUrl = toProviderDocumentFileRef(
				buildProviderDocumentObjectKey({ providerId: params.providerId, documentId: id, fileName })
			)
		} else if (isR2DocumentStorageConfigured()) {
			try {
				const uploaded = await uploadProviderDocumentObject({
					providerId: params.providerId,
					documentId: id,
					fileName,
					mimeType: mimeType || "application/pdf",
					body: params.fileBytes!,
				})
				fileUrl = uploaded.fileUrl
			} catch {
				// Keep uncertain uploads for reconciliation; deleting here could destroy a committed record.
				throw Object.assign(new Error("document_storage_upload_failed"), { status: 502 })
			}
		} else {
			if (!allowLegacyLocalDocumentUrls())
				throw Object.assign(new Error("document_storage_not_configured"), { status: 503 })
			fileUrl = `local://provider-documents/${params.providerId}/${id}/${fileName}`
		}
	} else if (!fileUrl) {
		if (!allowLegacyLocalDocumentUrls())
			throw Object.assign(new Error("document_file_required"), { status: 400 })
		fileUrl = `local://provider-documents/${params.providerId}/${id}/${fileName}`
	}
	assertAllowedProviderDocumentUrl(fileUrl)

	const metadataJson = {
		submissionFingerprint: submission.fingerprint,
		...(uploadIntegrity ? { integrity: uploadIntegrity } : {}),
		fileName,
		mimeType,
		sizeBytes: uploadIntegrity?.byteSize ?? normalizedSize,
		submissionNotes,
		source: "provider.settings.documents",
		storage:
			fileUrl.startsWith("r2:") || fileUrl.startsWith("r2-documents:")
				? "r2"
				: fileUrl.startsWith("local://")
					? "local"
					: "url",
	}
	const scope = (
		scopeType: ProviderDocumentScopeRecord["scopeType"],
		value: Pick<
			ProviderDocumentScopeRecord,
			"productId" | "resourceId" | "territoryCode" | "territoryLabel" | "activityClass"
		>
	): ProviderDocumentScopeRecord => ({ id: crypto.randomUUID(), scopeType, ...value })
	const emptyScope = {
		productId: null,
		resourceId: null,
		territoryCode: null,
		territoryLabel: null,
		activityClass: null,
	}
	const documentScopes: ProviderDocumentScopeRecord[] = [
		...evidence.productIds.map((productId) => scope("product", { ...emptyScope, productId })),
		...evidence.resourceIds.map((resourceId) => scope("resource", { ...emptyScope, resourceId })),
		...evidence.territories.map((territory) =>
			scope("territory", {
				...emptyScope,
				territoryCode: territory.code,
				territoryLabel: territory.label,
			})
		),
		...evidence.activityClasses.map((activityClass) =>
			scope("activity", { ...emptyScope, activityClass })
		),
	]

	await registerDocumentWithRetry(async () => {
		const tx = db
		await lockCommandIdempotency({ id: submission.leaseId, requestId: submission.requestId })
		const supersedeIds = replacement && replacement.status !== "verified" ? [replacement.id] : []
		for (const documentId of supersedeIds) {
			await tx
				.update(ProviderDocument)
				.set({ status: "superseded", updatedAt: now })
				.where(eq(ProviderDocument.id, documentId))
		}
		await tx.insert(ProviderDocument).values({
			id,
			providerId: params.providerId,
			type,
			definitionVersionId,
			replacesDocumentId: replacement?.id ?? null,
			status: "pending",
			fileUrl,
			metadataJson,
			issuer: evidence.issuer,
			issuedAt: evidence.issuedAt,
			expiresAt: evidence.expiresAt,
			subjectType: evidence.subjectType,
			subjectReference: evidence.subjectReference,
			reviewNotes: null,
			reviewedAt: null,
			reviewedBy: null,
			createdAt: now,
			updatedAt: now,
		})
		await tx.insert(ProviderDocumentInspection).values({
			id,
			documentId: id,
			providerId: params.providerId,
			processingState: "queued",
			createdAt: now,
			updatedAt: now,
		})
		await tx.insert(ProviderDocumentProcessingJob).values({
			id: `document-processing:${id}`,
			documentId: id,
			status: "queued",
			availableAt: now,
			createdAt: now,
			updatedAt: now,
		})
		if (documentScopes.length) {
			await tx.insert(ProviderDocumentScope).values(
				documentScopes.map((scope) => ({
					...scope,
					documentId: id,
					providerId: params.providerId,
					createdAt: now,
				}))
			)
		}

		await writeProviderAuditLog({
			providerId: params.providerId,
			actorUserId: params.actorUserId,
			action: "provider.document.submit",
			entityType: "ProviderDocument",
			entityId: id,
			beforeJson: replacement
				? { replacesDocumentId: replacement.id, predecessorStatus: replacement.status }
				: null,
			afterJson: {
				type,
				status: "pending",
				fileUrl,
				fileName,
				mimeType,
				sizeBytes: normalizedSize,
				evidence,
			},
			riskLevel: inferSettingsRiskLevel({ domain: "documents" }),
		})
		await completeCommandIdempotency({ id: submission.leaseId, response: { documentId: id } })
	}).catch((error) => {
		if (error instanceof Error && error.message === "idempotency_lease_changed") throw error
		throw Object.assign(new Error("document_registration_unconfirmed", { cause: error }), {
			status: 503,
		})
	})

	// Avoid a second full list query (can timeout on remote Postgres under load).
	return mapRow({
		id,
		providerId: params.providerId,
		type,
		status: "pending",
		fileUrl,
		metadataJson,
		issuer: evidence.issuer,
		issuedAt: evidence.issuedAt,
		expiresAt: evidence.expiresAt,
		subjectType: evidence.subjectType,
		subjectReference: evidence.subjectReference,
		scopes: documentScopes,
		reviewNotes: null,
		reviewedAt: null,
		reviewedBy: null,
		createdAt: now,
		updatedAt: now,
	})
}

/**
 * Internal-admin document review. Caller must already have passed
 * requireInternalAdmin — this does not use provider-role permissions
 * (providers may submit, but never self-verify KYC docs).
 */
export async function reviewProviderDocument(params: {
	providerId: string
	actorUserId: string
	documentId: string
	status: unknown
	reviewNotes?: unknown
	withdrawVerification?: boolean
	requireVerifiedPredecessor?: boolean
}) {
	const nextStatus = asDocumentStatus(params.status)
	if (nextStatus !== "verified" && nextStatus !== "rejected") {
		const error = new Error("invalid_review_status")
		;(error as Error & { status?: number }).status = 400
		throw error
	}

	let reviewNotes = String(params.reviewNotes ?? "").trim()
	if (nextStatus === "rejected" && !reviewNotes) {
		const error = new Error("review_notes_required")
		;(error as Error & { status?: number }).status = 400
		throw error
	}

	const existing = await db
		.select(documentColumns)
		.from(ProviderDocument)
		.where(
			and(
				eq(ProviderDocument.id, params.documentId),
				eq(ProviderDocument.providerId, params.providerId)
			)
		)
		.then(first)

	if (!existing?.id) {
		const error = new Error("not_found")
		;(error as Error & { status?: number }).status = 404
		throw error
	}

	const { assertDocumentReviewTransition } = await import("@/lib/documents/review-transition")
	assertDocumentReviewTransition({
		currentStatus: existing.status,
		nextStatus,
		withdrawVerification: params.withdrawVerification === true,
		reviewNotes,
	})
	const withdrawing = existing.status === "verified" && params.withdrawVerification === true
	if (params.requireVerifiedPredecessor && !withdrawing)
		throw Object.assign(new Error("document_not_verified"), { status: 409 })
	if (nextStatus === "verified" && isProviderDocumentExpired(existing.expiresAt)) {
		const error = new Error("document_expired")
		;(error as Error & { status?: number }).status = 422
		throw error
	}

	if (nextStatus === "verified") {
		if (existing.definitionVersionId) {
			const [definition] = await db
				.select({ key: DocumentDefinition.key })
				.from(DocumentDefinitionVersion)
				.innerJoin(
					DocumentDefinition,
					eq(DocumentDefinition.id, DocumentDefinitionVersion.definitionId)
				)
				.where(eq(DocumentDefinitionVersion.id, existing.definitionVersionId))
			if (!definition)
				throw Object.assign(new Error("document_definition_missing"), { status: 422 })
			reviewNotes = validateCoverageReviewNotes(definition.key, reviewNotes) ?? reviewNotes
		}
		const preview = await inspectProviderDocumentPreview({ fileUrl: existing.fileUrl })
		if (preview.state !== "ready") {
			throw Object.assign(new Error("document_preview_required"), { status: 422 })
		}
		const { documentInspectionGate, getProviderDocumentInspection } =
			await import("@/lib/documents/document-processing")
		const gate = documentInspectionGate(await getProviderDocumentInspection(existing.id))
		if (gate.blockers.length) {
			const error = new Error("document_processing_gate_blocked")
			;(error as Error & { status?: number; details?: string[] }).status = 422
			;(error as Error & { status?: number; details?: string[] }).details = gate.blockers
			throw error
		}
		if (gate.warnings.length && !reviewNotes) {
			throw Object.assign(new Error("document_manual_review_notes_required"), { status: 422 })
		}
	}

	const now = new Date()
	const before = (await withDocumentScopes([existing]))[0]!

	await withPostgresTransaction(async () => {
		const tx = db
		if (nextStatus === "verified") {
			await tx
				.select({ id: ProviderDocumentInspection.id })
				.from(ProviderDocumentInspection)
				.where(eq(ProviderDocumentInspection.documentId, existing.id))
				.for("update")
			const { documentInspectionGate, getProviderDocumentInspection } =
				await import("@/lib/documents/document-processing")
			const gate = documentInspectionGate(await getProviderDocumentInspection(existing.id))
			if (!gate.canReveal)
				throw Object.assign(new Error("document_processing_gate_blocked"), {
					status: 422,
					details: gate.blockers,
				})
		}
		if (nextStatus === "verified" && existing.replacesDocumentId) {
			await tx
				.select({ id: ProviderDocument.id })
				.from(ProviderDocument)
				.where(eq(ProviderDocument.id, existing.replacesDocumentId))
				.for("update")
			const siblings = await tx
				.select({ id: ProviderDocument.id })
				.from(ProviderDocument)
				.where(
					and(
						eq(ProviderDocument.replacesDocumentId, existing.replacesDocumentId),
						eq(ProviderDocument.status, "verified"),
						ne(ProviderDocument.id, existing.id)
					)
				)
				.limit(1)
			if (siblings.length)
				throw Object.assign(new Error("document_replacement_obsolete"), { status: 409 })
		}
		const changed = await tx
			.update(ProviderDocument)
			.set({
				status: nextStatus,
				reviewNotes: reviewNotes || null,
				reviewedAt: now,
				reviewedBy: params.actorUserId,
				updatedAt: now,
			})
			.where(
				and(eq(ProviderDocument.id, existing.id), eq(ProviderDocument.status, existing.status))
			)
			.returning({ id: ProviderDocument.id })
		if (!changed.length) throw Object.assign(new Error("not_pending"), { status: 409 })
		if (nextStatus === "verified" && existing.replacesDocumentId) {
			await tx
				.update(ProviderDocument)
				.set({ status: "superseded", updatedAt: now })
				.where(
					and(
						eq(ProviderDocument.id, existing.replacesDocumentId),
						eq(ProviderDocument.providerId, params.providerId),
						eq(ProviderDocument.status, "verified")
					)
				)
		}

		await writeProviderAuditLog({
			providerId: params.providerId,
			actorUserId: params.actorUserId,
			action: withdrawing ? "provider.document.verification_withdrawn" : "provider.document.review",
			entityType: "ProviderDocument",
			entityId: existing.id,
			beforeJson: {
				status: before.status,
				reviewNotes: before.reviewNotes,
			},
			afterJson: {
				status: nextStatus,
				reviewNotes: reviewNotes || null,
				evidence: {
					issuer: before.issuer,
					issuedAt: before.issuedAt,
					expiresAt: before.expiresAt,
					subjectType: before.subjectType,
					subjectReference: before.subjectReference,
					scopes: before.scopes,
				},
			},
			riskLevel: inferSettingsRiskLevel({ domain: "documents" }),
		})
	})

	await completeComplianceAssignment({
		providerId: params.providerId,
		domain: "documents",
		entityId: existing.id,
	})

	const updated = await listProviderDocuments(params.providerId)
	return updated.find((row) => row.id === existing.id)!
}

export function validateDocumentFile(file: File | null) {
	if (!file) return null
	if (file.size <= 0) {
		const error = new Error("empty_file")
		;(error as Error & { status?: number }).status = 400
		throw error
	}
	if (file.size > maxFileBytes) {
		const error = new Error("file_too_large")
		;(error as Error & { status?: number }).status = 400
		throw error
	}
	const fileName = file.name || "document"
	const mimeType = inferDocumentMimeType({
		mimeType: String(file.type || "").trim() || null,
		fileName,
	})
	if (String(file.type || "").trim() && !mimeType) {
		const error = new Error("unsupported_mime_type")
		;(error as Error & { status?: number }).status = 400
		throw error
	}
	return {
		fileName,
		mimeType,
		sizeBytes: file.size,
	}
}
