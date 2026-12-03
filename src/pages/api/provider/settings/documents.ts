import type { APIRoute } from "astro"
import {
	documentPipelineEnabled,
	documentPipelineDisabledResponse,
} from "@/lib/documents/activation"
import { experienceRequirementsHref } from "@/lib/verification/experience-requirements-navigation"
import { ZodError, z } from "zod"

import { requireProviderSessionSurface } from "@/lib/auth/requireProvider"
import {
	safeVerificationReturn,
	safeRatePlanPlaybookReturn,
	safeExperienceVerificationReturn,
} from "@/lib/auth/returnTo"
import { invalidateProvider, invalidateProviderGovernance } from "@/lib/cache/invalidation"
import { synchronizeComplianceCaseCompat } from "@/lib/casework/compliance-casework"
import { assertHolderDeclarationAllowsDocuments } from "@/lib/provider-holder-profile"
import {
	listProviderDocuments,
	providerDocumentTypes,
	providerDocumentTypeForDefinition,
	requiredKycDocumentTypes,
	submitProviderDocument,
	validateDocumentFile,
} from "@/lib/provider-documents"
import { and, db, eq, TourOperationalResource } from "@/shared/infrastructure/db/compat"
import { routes } from "@/lib/routes"
import { loadProviderVerificationResolution } from "@/lib/verification/requirement-context"
import { matchUpload, type VerificationRequirement } from "@/lib/verification/requirement-resolver"
import { copyVerificationNavigationQuery } from "@/lib/verification/navigation"
import { resolveProductCommercialDiagnosis } from "@/lib/commercial-policy/enforcement"
import { readPublishedDocumentDefinition } from "@/lib/documents/document-definitions"
import { confirmDirectDocumentUpload } from "@/lib/provider-document-storage"

const submitSchema = z.object({
	type: z.enum([
		"government_id",
		"business_registration",
		"tax_document",
		"ownership_proof",
		"operating_license",
		"insurance",
		"address_proof",
		"guide_credential",
		"route_review",
		"safety_protocol",
	]),
	fileUrl: z
		.string()
		.trim()
		.max(2000)
		.optional()
		.transform((value) => value || undefined),
	fileName: z.string().trim().max(240).optional(),
	mimeType: z.string().trim().max(120).optional(),
	sizeBytes: z.coerce.number().int().positive().optional(),
	submissionNotes: z.string().trim().max(2000).optional(),
	issuer: z.string().trim().max(240).optional(),
	issuedAt: z.string().trim().max(40).optional(),
	expiresAt: z.string().trim().max(40).optional(),
	subjectType: z.enum(["provider", "legal_entity", "person", "resource", "third_party"]).optional(),
	subjectReference: z.string().trim().max(240).optional(),
	replacesDocumentId: z.string().trim().max(160).optional(),
})

function json(payload: unknown, status = 200) {
	return new Response(JSON.stringify(payload), {
		status,
		headers: { "Content-Type": "application/json" },
	})
}

/** Browser form navigation must 303 back to Verificación — never dump API JSON. */
function shouldReturnHtmlRedirect(request: Request) {
	const accept = (request.headers.get("accept") ?? "").toLowerCase()
	const fetchDest = request.headers.get("sec-fetch-dest") ?? ""
	const fetchMode = request.headers.get("sec-fetch-mode") ?? ""
	const contentType = request.headers.get("content-type") ?? ""
	// Explicit JSON API clients (integration tests / fetch) keep JSON responses.
	const wantsJsonOnly = accept.includes("application/json") && !accept.includes("text/html")
	if (wantsJsonOnly) return false
	if (accept.includes("text/html")) return true
	if (fetchDest === "document" || fetchMode === "navigate") return true
	// Multipart without JSON Accept → classic form post (incl. after data-astro-reload).
	if (contentType.includes("multipart/form-data")) return true
	return false
}

function applyOptionalDocumentContext(
	target: URL,
	returnToRaw: unknown,
	verticalRaw: unknown,
	scopeProductIdRaw?: unknown
) {
	const scopeProductId = String(scopeProductIdRaw ?? "").trim()
	if (scopeProductId && scopeProductId.length < 180)
		target.searchParams.set("scopeProductId", scopeProductId)
	const safe = safeRatePlanPlaybookReturn(returnToRaw)
	if (safe) {
		const source = new URL(safe, "http://fastt.local")
		target.searchParams.set("returnTo", `${source.pathname}${source.search}`)
		for (const key of ["playbook", "step", "flow", "productId", "variantId", "ratePlanId"]) {
			const value = source.searchParams.get(key)
			if (value) target.searchParams.set(key, value)
		}
		const vertical = String(verticalRaw ?? "").trim()
		if (vertical === "tour" || vertical === "hotel")
			target.searchParams.set("playbookVertical", vertical)
		return
	}
	const preview = safeVerificationReturn(returnToRaw)
	if (!preview) return
	target.searchParams.set("returnTo", preview)
}

function applyVerificationNavigationContext(target: URL, request: Request) {
	copyVerificationNavigationQuery(target, new URL(request.url))
}

function redirectToEvidenceDetail(
	request: Request,
	returnTo: unknown,
	scopeProductId: unknown,
	outcome: Record<string, string>
) {
	const safe = safeExperienceVerificationReturn(returnTo)
	const productId =
		String(scopeProductId ?? "").trim() || new URL(request.url).searchParams.get("experience")
	if (!safe || !productId) return null
	const target = new URL(safe, request.url)
	if (target.pathname !== `/product/${encodeURIComponent(productId)}/verification`) return null
	for (const key of ["result", "error", "type", "documentSubmissionKey", "documentSubmissionForm"])
		target.searchParams.delete(key)
	for (const [key, value] of Object.entries(outcome)) if (value) target.searchParams.set(key, value)
	target.hash = "document-upload"
	return Response.redirect(target.toString(), 303)
}

export function redirectAfterSubmit(
	request: Request,
	result: string,
	type: string,
	returnToRaw?: unknown,
	verticalRaw?: unknown,
	scopeProductIdRaw?: unknown
) {
	const detail = redirectToEvidenceDetail(request, returnToRaw, scopeProductIdRaw, { result, type })
	if (detail) return detail
	const isOptional = !(requiredKycDocumentTypes as readonly string[]).includes(type as any)
	const tourTab = new URL(request.url).searchParams.get("tab")
	const inlineTour =
		isOptional &&
		new URL(request.url).searchParams.get("line") === "tour" &&
		(tourTab === "activity" || tourTab === "safety")
	const path =
		isOptional && !inlineTour
			? routes.providerSettingsVerificationDocuments()
			: routes.providerSettingsVerification()
	const target = new URL(path, request.url)
	target.searchParams.set("result", result)
	if (type) target.searchParams.set("type", type)
	if (isOptional && !inlineTour)
		applyOptionalDocumentContext(target, returnToRaw, verticalRaw, scopeProductIdRaw)
	applyVerificationNavigationContext(target, request)
	if (inlineTour && target.searchParams.get("experience"))
		return Response.redirect(
			new URL(
				experienceRequirementsHref(target.searchParams.get("experience")!, target),
				request.url
			),
			303
		)
	// Hash is fine in Location for browsers; keep slot focus after reload.
	if (!isOptional && type) target.hash = `kyc-slot-${type}`
	return Response.redirect(target.toString(), 303)
}

export function redirectAfterFormError(
	request: Request,
	errorCode: string,
	type?: string,
	returnToRaw?: unknown,
	verticalRaw?: unknown,
	scopeProductIdRaw?: unknown,
	retrySubmission?: { key: string; form: string }
) {
	const detail = redirectToEvidenceDetail(request, returnToRaw, scopeProductIdRaw, {
		result: "error",
		error: errorCode,
		type: String(type ?? ""),
		...(retrySubmission &&
		[
			"document_storage_upload_failed",
			"document_registration_unconfirmed",
			"document_submission_in_progress",
		].includes(errorCode)
			? { documentSubmissionKey: retrySubmission.key, documentSubmissionForm: retrySubmission.form }
			: {}),
	})
	if (detail) return detail
	const rawType = String(type ?? "").trim()
	const isOptional =
		rawType.length > 0 && !(requiredKycDocumentTypes as readonly string[]).includes(rawType as any)
	const tourTab = new URL(request.url).searchParams.get("tab")
	const inlineTour =
		isOptional &&
		new URL(request.url).searchParams.get("line") === "tour" &&
		(tourTab === "activity" || tourTab === "safety")
	const path =
		isOptional && !inlineTour
			? routes.providerSettingsVerificationDocuments()
			: routes.providerSettingsVerification()
	const target = new URL(path, request.url)
	target.searchParams.set("result", "error")
	if (
		retrySubmission &&
		[
			"document_storage_upload_failed",
			"document_registration_unconfirmed",
			"document_submission_in_progress",
		].includes(errorCode)
	) {
		target.searchParams.set("documentSubmissionKey", retrySubmission.key)
		target.searchParams.set("documentSubmissionForm", retrySubmission.form)
	}
	target.searchParams.set("error", errorCode)
	if (rawType) target.searchParams.set("type", rawType)
	if (isOptional && !inlineTour)
		applyOptionalDocumentContext(target, returnToRaw, verticalRaw, scopeProductIdRaw)
	applyVerificationNavigationContext(target, request)
	if (inlineTour && target.searchParams.get("experience"))
		return Response.redirect(
			new URL(
				experienceRequirementsHref(target.searchParams.get("experience")!, target),
				request.url
			),
			303
		)
	return Response.redirect(target.toString(), 303)
}

export const GET: APIRoute = async ({ request }) => {
	try {
		const { provider } = await requireProviderSessionSurface(request)
		const providerId = provider.providerId

		const documents = await listProviderDocuments(providerId)
		const permissions = provider.permissions

		return json({
			documents,
			documentTypes: providerDocumentTypes,
			permissions: {
				canManageDocuments: permissions.canManageDocuments,
			},
			counts: {
				total: documents.length,
				pending: documents.filter((row) => row.status === "pending").length,
				verified: documents.filter((row) => row.status === "verified").length,
				rejected: documents.filter((row) => row.status === "rejected").length,
			},
		})
	} catch (err: any) {
		if (err instanceof Response) return err
		return json({ error: String(err?.message || "Unknown error") }, 400)
	}
}

export const POST: APIRoute = async ({ request }) => {
	if (
		request.headers.get("origin") &&
		request.headers.get("origin") !== new URL(request.url).origin
	)
		return json({ error: "invalid_origin" }, 403)
	if (!documentPipelineEnabled()) return documentPipelineDisabledResponse()
	const preferRedirect = shouldReturnHtmlRedirect(request)
	let formTypeHint = ""
	let returnToHint = ""
	let verticalHint = ""
	let scopeProductIdHint = ""
	let retrySubmission: { key: string; form: string } | undefined
	try {
		const { user, provider } = await requireProviderSessionSurface(request)
		const providerId = provider.providerId

		const form = await request.formData()
		const submissionKey = String(
			request.headers.get("idempotency-key") ?? form.get("idempotencyKey") ?? ""
		).trim()
		if (!submissionKey || submissionKey.length > 200)
			throw Object.assign(new Error("idempotency_key_required"), { status: 400 })
		retrySubmission = {
			key: submissionKey,
			form: String(form.get("submissionForm") ?? "").slice(0, 200),
		}
		const action = String(form.get("action") ?? "submit")
		formTypeHint = String(form.get("type") ?? "").trim()
		await assertHolderDeclarationAllowsDocuments(providerId, formTypeHint)
		returnToHint = String(form.get("returnTo") ?? "").trim()
		verticalHint = String(form.get("playbookVertical") ?? "").trim()
		scopeProductIdHint = String(form.get("scopeProductId") ?? "").trim()

		// Document review is internal-admin only (/api/admin/providers/documents).
		if (action === "review") {
			if (preferRedirect) {
				return redirectAfterFormError(
					request,
					"forbidden_review",
					formTypeHint,
					returnToHint,
					verticalHint,
					scopeProductIdHint
				)
			}
			return json(
				{
					error: "forbidden",
					message:
						"La verificación de documentos la realiza el equipo interno de Fastt. Usa /admin/providers.",
				},
				403
			)
		}

		// Same gate as verification UI (session surface), before storage/DB work.
		if (!provider.permissions?.canManageDocuments) {
			if (preferRedirect) {
				return redirectAfterFormError(
					request,
					"forbidden",
					formTypeHint,
					returnToHint,
					verticalHint,
					scopeProductIdHint
				)
			}
			return json({ error: "forbidden" }, 403)
		}

		const file = form.get("file")
		const fileMeta = validateDocumentFile(file instanceof File ? file : null)
		const loadedResolution = await loadProviderVerificationResolution(providerId)
		const postedType = String(form.get("type") ?? "").trim()
		let matchedRequirement: VerificationRequirement | null = null
		const definitionId = String(form.get("definitionVersionId") ?? "").trim()
		const policyKey = String(form.get("policyRequirementKey") ?? "").trim()
		const policyProductId = String(form.get("policyProductId") ?? scopeProductIdHint).trim()
		if (definitionId && policyKey && policyProductId) {
			const { diagnosis } = await resolveProductCommercialDiagnosis({
				providerId,
				productId: policyProductId,
			})
			const requirement = diagnosis.applicableRequirements?.find(
				(item) => item.key === policyKey && item.policyVersionId === form.get("policyVersionId")
			)
			if (
				diagnosis.policyStatus !== "supported" ||
				!requirement?.documentAcceptance?.alternatives.some((alternative) =>
					alternative.allOf.some((part) => part.definitionVersionId === definitionId)
				)
			)
				return json({ error: "document_not_applicable" }, 422)
			const definition = await readPublishedDocumentDefinition(definitionId)
			const family = providerDocumentTypeForDefinition(definition)
			if (!family) return json({ error: "document_not_applicable" }, 422)
			const selector = requirement.condition?.evidenceSubjectSelector
			const providerWide = requirement.condition?.evidenceScope === "provider"
			matchedRequirement = {
				id:
					selector === "guides"
						? "tour.guide_credential"
						: selector === "operator"
							? "tour.operator_license"
							: `policy.${policyKey}`,
				label: definition.label,
				layer: providerWide ? "shared" : "tour",
				presentationArea: "activity",
				documentType: family,
				uploadValue: postedType,
				accountDocuments: providerWide,
				appliesBecause: requirement.blockingAction,
				scopes: {
					productIds: providerWide ? [] : [policyProductId],
					territoryCodes: [],
					resourceIds: [],
					activityClasses: [],
				},
			}
		} else if (loadedResolution.enforced && loadedResolution.resolution) {
			matchedRequirement = matchUpload(loadedResolution.resolution, postedType)
			if (!matchedRequirement?.documentType) {
				if (preferRedirect) {
					return redirectAfterFormError(
						request,
						"document_not_applicable",
						postedType,
						returnToHint,
						verticalHint,
						scopeProductIdHint
					)
				}
				return json({ error: "document_not_applicable" }, 422)
			}
		}
		const parsed = submitSchema.parse({
			type: matchedRequirement?.documentType ?? form.get("type"),
			fileUrl: form.get("fileUrl") || undefined,
			fileName: form.get("fileName") || fileMeta?.fileName || undefined,
			mimeType: form.get("mimeType") || fileMeta?.mimeType || undefined,
			sizeBytes: form.get("sizeBytes") || fileMeta?.sizeBytes || undefined,
			submissionNotes: form.get("submissionNotes") || undefined,
			issuer: form.get("issuer") || undefined,
			issuedAt: form.get("issuedAt") || undefined,
			expiresAt: form.get("expiresAt") || undefined,
			subjectType: form.get("subjectType") || undefined,
			subjectReference: form.get("subjectReference") || undefined,
			replacesDocumentId: form.get("replacesDocumentId") || undefined,
		})
		const territoryCodes = [
			...new Set(
				form
					.getAll("territoryCode")
					.map(String)
					.map((value) => value.trim())
					.filter(Boolean)
			),
		]
		const territoryLabel = String(form.get("territoryLabel") ?? "").trim()
		const postedProductIds = form
			.getAll("scopeProductId")
			.map((value) => String(value).trim())
			.filter(Boolean)
		const postedResourceIds = form
			.getAll("scopeResourceId")
			.map((value) => String(value).trim())
			.filter(Boolean)
		const postedActivities = form
			.getAll("activityClass")
			.map((value) => String(value).trim())
			.filter(Boolean)
		const isGuideCredential = matchedRequirement?.id === "tour.guide_credential"
		if (isGuideCredential && parsed.subjectReference) {
			const guide = await db
				.select({ id: TourOperationalResource.id })
				.from(TourOperationalResource)
				.where(
					and(
						eq(TourOperationalResource.id, parsed.subjectReference),
						eq(TourOperationalResource.providerId, providerId),
						eq(TourOperationalResource.type, "guide"),
						eq(TourOperationalResource.status, "active")
					)
				)
			if (!guide.length) throw new Error("document_subject_not_found")
		}
		const requiresProductScope =
			matchedRequirement?.layer === "lodging" || matchedRequirement?.layer === "tour"
		const evidence = {
			issuer: parsed.issuer,
			issuedAt: parsed.issuedAt,
			expiresAt: parsed.expiresAt,
			subjectType: parsed.subjectType,
			subjectReference: parsed.subjectReference,
			productIds: postedProductIds,
			resourceIds: postedResourceIds,
			territories: territoryCodes.map((code) => ({ code, label: territoryLabel })),
			activityClasses: postedActivities,
		}

		let fileBytes: Uint8Array | null = null
		const directUpload = String(form.get("directUploadSha256") ?? "").trim()
		if (directUpload) {
			if (file instanceof File && file.size > 0) throw new Error("ambiguous_document_source")
			const confirmed = await confirmDirectDocumentUpload(providerId, {
				idempotencyKey: submissionKey,
				sha256: directUpload,
				fileName: parsed.fileName,
				mimeType: parsed.mimeType,
				sizeBytes: parsed.sizeBytes,
			})
			fileBytes = confirmed.bytes
		}
		if (file instanceof File && typeof file.arrayBuffer === "function") {
			fileBytes = new Uint8Array(await file.arrayBuffer())
		}

		const submitted = await submitProviderDocument({
			idempotencyKey: submissionKey,
			providerId,
			actorUserId: user.id,
			type: parsed.type,
			definitionVersionId: form.get("definitionVersionId"),
			fileUrl: parsed.fileUrl,
			fileName: parsed.fileName,
			mimeType: parsed.mimeType,
			sizeBytes: parsed.sizeBytes,
			submissionNotes: parsed.submissionNotes,
			evidence,
			requireProductScope: requiresProductScope,
			requireSubjectReference: isGuideCredential,
			allowedSubjectTypes: isGuideCredential
				? ["person", "resource"]
				: matchedRequirement?.id === "tour.operator_license"
					? ["provider", "legal_entity", "third_party"]
					: undefined,
			scopeProductType:
				matchedRequirement?.layer === "tour"
					? "tour"
					: matchedRequirement?.layer === "lodging"
						? "hotel"
						: undefined,
			replacesDocumentId: parsed.replacesDocumentId,
			fileBytes,
			directUploadVerified: Boolean(directUpload),
		})
		const effects = await Promise.allSettled([
			synchronizeComplianceCaseCompat({
				providerId,
				domain: "documents",
				sourceType: "ProviderDocument",
				sourceRef: submitted.id,
				summary: `Revisión documental: ${submitted.typeLabel}`,
			}),
			invalidateProvider(providerId),
			invalidateProviderGovernance(providerId, "provider_document_submitted"),
		])
		if (effects.some((effect) => effect.status === "rejected"))
			console.warn("provider.document.post_commit_refresh_pending", {
				providerId,
				documentId: submitted.id,
			})

		return preferRedirect
			? redirectAfterSubmit(
					request,
					"submitted",
					parsed.type,
					returnToHint,
					verticalHint,
					scopeProductIdHint
				)
			: json(
					{
						ok: true,
						document: submitted,
						redirectTo: redirectAfterSubmit(
							request,
							"submitted",
							parsed.type,
							returnToHint,
							verticalHint,
							scopeProductIdHint
						).headers.get("location"),
					},
					201
				)
	} catch (err: any) {
		if (err instanceof Response) {
			// Auth redirects/forbidden — keep as-is for API clients; form posts go back to UI.
			if (preferRedirect && err.status >= 400 && err.status < 500 && err.status !== 401) {
				const code = err.status === 403 ? "forbidden" : "upload_failed"
				return redirectAfterFormError(
					request,
					code,
					formTypeHint,
					returnToHint,
					verticalHint,
					scopeProductIdHint
				)
			}
			return err
		}
		if (preferRedirect) {
			console.error("provider.settings.documents.submit_failed", {
				type: formTypeHint || null,
				error:
					err instanceof ZodError ? "validation_error" : String(err?.message || "upload_failed"),
			})
			const code =
				err instanceof ZodError
					? "validation_error"
					: String(err?.message || "upload_failed")
							.replace(/[^a-zA-Z0-9._-]+/g, "_")
							.slice(0, 64) || "upload_failed"
			return redirectAfterFormError(
				request,
				code,
				formTypeHint,
				returnToHint,
				verticalHint,
				scopeProductIdHint,
				retrySubmission
			)
		}
		if (err instanceof ZodError)
			return json({ error: "validation_error", details: err.issues }, 400)
		const status = typeof err?.status === "number" ? err.status : 400
		console.error("provider.settings.documents.submit_failed", {
			type: formTypeHint || null,
			error: String(err?.message || "Unknown error").slice(0, 120),
			status,
		})
		return json({ error: String(err?.message || "Unknown error") }, status)
	}
}
