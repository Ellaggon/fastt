import { z } from "zod"
import {
	and,
	db,
	desc,
	eq,
	sql,
	ProviderCommercialLine,
	ProviderUser,
	ProviderAuditLog,
	ComplianceCase,
	CaseTask,
	CaseActivityEvent,
} from "@/shared/infrastructure/db/compat"
import {
	CommercialAgreementTemplate,
	ProviderCommercialAgreement,
} from "@/shared/infrastructure/db/schema/tables"
import { selectAgreementTemplate } from "../../domain/commercial-agreement-template"
import {
	commercialSnapshotHash,
	standardAgreementGenerationAvailable,
	standardAgreementSourceSchema,
	readStandardAgreementSource,
} from "../../domain/standard-agreement-snapshot"
import { AgreementTemplateError } from "./CommercialAgreementTemplateRepository"
import {
	readCommercialAgreementIdentity,
	type OfferedTerms,
	type AgreementRow,
} from "./CommercialAgreementRepository"
import { commercialAgreementAccess } from "../../commercial-agreement-preparation"
import { verifySigningAuthorization } from "./CommercialAgreementSignerRepository"
import { hasRepresentativeAccess } from "./AgreementRepresentativeAccessRepository"

const generationInputSchema = z.strictObject({
	providerId: z.string().min(1),
	actorUserId: z.string().min(1),
	signerUserId: z.string().min(1),
	authorizationId: z.string().min(1),
})

/** Generates a frozen proposal, not an offer, acceptance, sale permission or payment capability. */
export async function prepareStandardCommercialAgreement(input: unknown) {
	if (!standardAgreementGenerationAvailable())
		throw new AgreementTemplateError("standard_agreement_generation_disabled", 404)
	const value = generationInputSchema.parse(input)
	return db.transaction(async (tx) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`commercial-agreement:${value.providerId}:tour`}, 0))`
		)
		// Future publication commands must take this same catalogue lock before changing coverage.
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended('commercial-template-catalogue', 0))`
		)
		const [member] = await tx
			.select()
			.from(ProviderUser)
			.where(
				and(
					eq(ProviderUser.providerId, value.providerId),
					eq(ProviderUser.userId, value.actorUserId)
				)
			)
		if (
			!member &&
			!(
				value.actorUserId === value.signerUserId &&
				(await hasRepresentativeAccess(tx, value.providerId, value.actorUserId))
			)
		)
			throw new AgreementTemplateError("requester_not_member", 403)
		if (!(await commercialAgreementAccess(value.providerId)).enabled)
			throw new AgreementTemplateError("commercial_agreements_disabled", 404)
		const current = await readCommercialAgreementIdentity(tx, value.providerId)
		const [line] = await tx
			.select()
			.from(ProviderCommercialLine)
			.where(
				and(
					eq(ProviderCommercialLine.providerId, value.providerId),
					eq(ProviderCommercialLine.line, "tour")
				)
			)
		if (line?.collectionModel !== "property_collect")
			throw new AgreementTemplateError("declare_collection_first", 422)
		if (
			!current.sellerName ||
			current.verification?.status !== "approved" ||
			current.holder.declarationStatus !== "verified" ||
			current.tax?.status !== "verified"
		)
			throw new AgreementTemplateError("verified_identity_and_tax_required", 422)
		if (current.holder.taxResidenceCountry !== current.holder.holderCountry)
			throw new AgreementTemplateError("cross_border_contract_requires_review", 422)
		const authorization = await verifySigningAuthorization(
			tx,
			value.providerId,
			value.signerUserId,
			value.authorizationId
		)
		const now = new Date()
		const parts = new Intl.DateTimeFormat("en", {
			timeZone: current.timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
		}).formatToParts(now)
		const part = (type: string) => parts.find((p) => p.type === type)!.value
		const today = `${part("year")}-${part("month")}-${part("day")}`
		const templates = await tx
			.select()
			.from(CommercialAgreementTemplate)
			.where(eq(CommercialAgreementTemplate.status, "published"))
			.for("share")
		const selection = selectAgreementTemplate(
			templates.map((row) => row.payloadJson),
			{
				line: "tour",
				contractCountry: current.holder.holderCountry,
				collectionModel: line.collectionModel,
				holderType: current.holder.holderType,
				language: "es",
				onDate: today,
			}
		)
		if (selection.status !== "selected")
			throw new AgreementTemplateError(`template_${selection.status}`, 422)
		if (new Date(selection.template.publication.publishedAt) > now)
			throw new AgreementTemplateError("template_not_configured", 422)
		const template = templates.find(
			(row) => row.key === selection.template.key && row.version === selection.template.version
		)!
		const source = standardAgreementSourceSchema.parse({
			templateId: template.id,
			template: selection.template,
			authorizationId: authorization.id,
			documentId: authorization.documentId,
			documentHash: authorization.documentHash,
			signerUserId: value.signerUserId,
			identityHash: current.hash,
		})
		const sourceHash = commercialSnapshotHash(source)
		const agreements = await tx
			.select()
			.from(ProviderCommercialAgreement)
			.where(
				and(
					eq(ProviderCommercialAgreement.providerId, value.providerId),
					eq(ProviderCommercialAgreement.line, "tour")
				)
			)
			.orderBy(desc(ProviderCommercialAgreement.version))
		const existing = agreements.find(
			(row) =>
				readStandardAgreementSource(row) &&
				commercialSnapshotHash(readStandardAgreementSource(row)) === sourceHash
		)
		if (existing) {
			if (existing.status === "withdrawn")
				throw new AgreementTemplateError("standard_proposal_withdrawn")
			return { reused: true, agreement: existing }
		}
		if (agreements.some((row) => ["requested", "offered"].includes(row.status)))
			throw new AgreementTemplateError("pending_proposal_requires_review")
		// An accepted contract is never silently replaced by a background generation retry.
		if (agreements.some((row) => row.status === "accepted"))
			throw new AgreementTemplateError("accepted_agreement_requires_review")
		const terms: OfferedTerms & { generationSourceHash: string; standardSource: unknown } = {
			...selection.template.terms,
			sellerName: current.sellerName,
			beneficiaryProviderId: value.providerId,
			identityHash: current.hash,
			collectionModel: "property_collect",
			timeZone: current.timeZone,
			generationSourceHash: sourceHash,
			standardSource: source,
		}
		const [saved] = await tx
			.insert(ProviderCommercialAgreement)
			.values({
				id: crypto.randomUUID(),
				providerId: value.providerId,
				line: "tour",
				version: (agreements[0]?.version ?? 0) + 1,
				status: "requested",
				requestedByUserId: value.actorUserId,
				termsJson: terms,
				termsHash: commercialSnapshotHash(terms),
				authorizedSignerUserId: value.signerUserId,
				representationReference: authorization.id,
			})
			.returning()
		await tx.insert(ProviderAuditLog).values({
			id: crypto.randomUUID(),
			providerId: value.providerId,
			actorUserId: value.actorUserId,
			action: "commercial_agreement.standard_prepared",
			entityType: "ProviderCommercialAgreement",
			entityId: saved.id,
			riskLevel: "high",
			afterJson: {
				version: saved.version,
				templateId: template.id,
				templateVersion: template.version,
				sourceHash,
				authorizationId: authorization.id,
				offered: false,
				accepted: false,
			},
		})
		return { reused: false, agreement: saved }
	})
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

export async function revalidateStandardCommercialAgreement(tx: Tx, row: AgreementRow) {
	if (
		!standardAgreementGenerationAvailable() ||
		!(await commercialAgreementAccess(row.providerId)).enabled
	)
		throw new AgreementTemplateError("commercial_agreements_disabled", 404)
	const source = standardAgreementSourceSchema.parse(readStandardAgreementSource(row))
	const terms = row.termsJson as OfferedTerms & { generationSourceHash: string }
	if (
		commercialSnapshotHash(source) !== terms.generationSourceHash ||
		commercialSnapshotHash(terms) !== row.termsHash ||
		row.authorizedSignerUserId !== source.signerUserId
	)
		throw new AgreementTemplateError("standard_proposal_changed")
	const [template] = await tx
		.select()
		.from(CommercialAgreementTemplate)
		.where(eq(CommercialAgreementTemplate.id, source.templateId))
		.for("share")
	if (
		!template ||
		template.status !== "published" ||
		commercialSnapshotHash(template.payloadJson) !== commercialSnapshotHash(source.template)
	)
		throw new AgreementTemplateError("standard_template_obsolete")
	await verifySigningAuthorization(tx, row.providerId, source.signerUserId, source.authorizationId)
	const current = await readCommercialAgreementIdentity(tx, row.providerId)
	const [line] = await tx
		.select()
		.from(ProviderCommercialLine)
		.where(
			and(
				eq(ProviderCommercialLine.providerId, row.providerId),
				eq(ProviderCommercialLine.line, "tour")
			)
		)
	if (
		current.hash !== source.identityHash ||
		current.hash !== terms.identityHash ||
		line?.collectionModel !== "property_collect" ||
		current.verification?.status !== "approved" ||
		current.tax?.status !== "verified" ||
		current.holder.declarationStatus !== "verified"
	)
		throw new AgreementTemplateError("identity_changed")
	const { agreementValidity } = await import("../../domain/commercial-agreement")
	if (
		agreementValidity({
			...terms,
			status: "accepted",
			acceptedAt: new Date(),
			identityMatches: true,
		}) !== "active"
	)
		throw new AgreementTemplateError("proposal_expired")
}

/** Available only inside the existing authorized cohort; never widens preparation or enforcement. */
export async function presentStandardCommercialAgreement(input: {
	providerId: string
	actorUserId: string
	agreementId: string
	termsHash: string
}) {
	if (
		!standardAgreementGenerationAvailable() ||
		!(await commercialAgreementAccess(input.providerId)).enabled
	)
		throw new AgreementTemplateError("commercial_agreements_disabled", 404)
	return db.transaction(async (tx) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`commercial-agreement:${input.providerId}:tour`}, 0))`
		)
		const [member] = await tx
			.select()
			.from(ProviderUser)
			.where(
				and(
					eq(ProviderUser.providerId, input.providerId),
					eq(ProviderUser.userId, input.actorUserId)
				)
			)
		const [row] = await tx
			.select()
			.from(ProviderCommercialAgreement)
			.where(
				and(
					eq(ProviderCommercialAgreement.id, input.agreementId),
					eq(ProviderCommercialAgreement.providerId, input.providerId)
				)
			)
		if (
			!readStandardAgreementSource(row) ||
			row.termsHash !== input.termsHash ||
			!["requested", "offered"].includes(row.status)
		)
			throw new AgreementTemplateError("proposal_obsolete")
		if (
			!member &&
			(row.authorizedSignerUserId !== input.actorUserId ||
				!(await hasRepresentativeAccess(tx, input.providerId, input.actorUserId)))
		)
			throw new AgreementTemplateError("requester_not_member", 403)
		await revalidateStandardCommercialAgreement(tx, row)
		if (row.status === "offered") return row
		const [saved] = await tx
			.update(ProviderCommercialAgreement)
			.set({
				status: "offered",
				offeredAt: new Date(),
				offeredByUserId: input.actorUserId,
				updatedAt: new Date(),
			})
			.where(eq(ProviderCommercialAgreement.id, row.id))
			.returning()
		await tx.insert(ProviderAuditLog).values({
			id: crypto.randomUUID(),
			providerId: input.providerId,
			actorUserId: input.actorUserId,
			action: "commercial_agreement.standard_offered",
			entityType: "ProviderCommercialAgreement",
			entityId: row.id,
			riskLevel: "high",
			afterJson: { termsHash: row.termsHash, accepted: false },
		})
		return saved
	})
}

/** Exception intake only: creates manual review, never accepts or changes an accepted agreement. */
export async function requestStandardCommercialAgreementReview(input: unknown) {
	const value = z
		.strictObject({
			providerId: z.string().min(1),
			actorUserId: z.string().min(1),
			agreementId: z.string().min(1).optional(),
			reason: z.string().trim().min(12).max(2000),
		})
		.parse(input)
	if (
		!standardAgreementGenerationAvailable() ||
		!(await commercialAgreementAccess(value.providerId)).enabled
	)
		throw new AgreementTemplateError("commercial_agreements_disabled", 404)
	return db.transaction(async (tx) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`commercial-agreement:${value.providerId}:tour`}, 0))`
		)
		const [member] = await tx
			.select()
			.from(ProviderUser)
			.where(
				and(
					eq(ProviderUser.providerId, value.providerId),
					eq(ProviderUser.userId, value.actorUserId)
				)
			)
		if (!member) throw new AgreementTemplateError("requester_not_member", 403)
		const rows = await tx
			.select()
			.from(ProviderCommercialAgreement)
			.where(
				and(
					eq(ProviderCommercialAgreement.providerId, value.providerId),
					eq(ProviderCommercialAgreement.line, "tour")
				)
			)
			.orderBy(desc(ProviderCommercialAgreement.version))
		const pending = rows.find((row) => ["requested", "offered"].includes(row.status))
		const previous = value.agreementId
			? rows.find((row) => row.id === value.agreementId)
			: undefined
		if (
			previous?.status === "accepted" ||
			(!previous && rows.some((row) => row.status === "accepted"))
		)
			throw new AgreementTemplateError("accepted_agreement_requires_review")
		if (previous?.status === "withdrawn" && pending?.caseId) {
			const [event] = await tx
				.select({ id: CaseActivityEvent.id })
				.from(CaseActivityEvent)
				.where(
					and(
						eq(CaseActivityEvent.caseId, pending.caseId),
						sql`${CaseActivityEvent.metadataJson}->>'previousAgreementId' = ${previous.id}`
					)
				)
				.limit(1)
			if (event) return { agreement: pending, reused: true }
		}
		if (
			value.agreementId &&
			(!previous ||
				!readStandardAgreementSource(previous) ||
				!["requested", "offered"].includes(previous.status))
		)
			throw new AgreementTemplateError("proposal_obsolete")
		if (pending && pending.id !== previous?.id) {
			if (!value.agreementId && pending.caseId) return { agreement: pending, reused: true }
			throw new AgreementTemplateError("pending_proposal_requires_review")
		}
		if (previous)
			await tx
				.update(ProviderCommercialAgreement)
				.set({ status: "withdrawn", updatedAt: new Date() })
				.where(eq(ProviderCommercialAgreement.id, previous.id))
		const id = crypto.randomUUID(),
			caseId = crypto.randomUUID()
		await tx.insert(ComplianceCase).values({
			id: caseId,
			caseNumber: `CC-${caseId.replaceAll("-", "").slice(0, 12).toUpperCase()}`,
			providerId: value.providerId,
			domain: "verification",
			sourceType: "ProviderCommercialAgreement",
			sourceRef: id,
			summary: "Revisar excepción de acuerdo comercial",
			createdBy: value.actorUserId,
		})
		await tx.insert(CaseTask).values({
			id: crypto.randomUUID(),
			caseId,
			taskKey: "commercial_agreement",
			taskType: "commercial_agreement",
			dueAt: new Date(Date.now() + 48 * 3600000),
		})
		await tx.insert(CaseActivityEvent).values({
			id: crypto.randomUUID(),
			caseId,
			eventType: "information_received",
			actorUserId: value.actorUserId,
			summary: value.reason,
			metadataJson: {
				standardAgreementException: true,
				previousAgreementId: previous?.id ?? null,
			},
		})
		const [agreement] = await tx
			.insert(ProviderCommercialAgreement)
			.values({
				id,
				providerId: value.providerId,
				line: "tour",
				version: (rows[0]?.version ?? 0) + 1,
				status: "requested",
				requestedByUserId: value.actorUserId,
				caseId,
			})
			.returning()
		await tx.insert(ProviderAuditLog).values({
			id: crypto.randomUUID(),
			providerId: value.providerId,
			actorUserId: value.actorUserId,
			action: "commercial_agreement.exception_requested",
			entityType: "ProviderCommercialAgreement",
			entityId: id,
			riskLevel: "high",
			beforeJson: { previousAgreementId: previous?.id ?? null },
			afterJson: { caseId, version: agreement.version, accepted: false },
		})
		return { agreement, reused: false }
	})
}
