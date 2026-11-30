import { z } from "zod"
import {
	and,
	db,
	eq,
	sql,
	ProviderDocument,
	ProviderHolderProfile,
	ProviderUser,
	DocumentDefinition,
	DocumentDefinitionVersion,
	AuditEvent,
	User,
	gt,
	isNull,
} from "@/shared/infrastructure/db/compat"
import { CommercialAgreementSignerAuthorization } from "@/shared/infrastructure/db/schema/tables"
import { commercialSnapshotHash } from "../../domain/standard-agreement-snapshot"
import {
	hasRepresentativeAccess,
	listRepresentativeAccounts,
} from "./AgreementRepresentativeAccessRepository"
import {
	requireAgreementTemplateCatalogue,
	AgreementTemplateError,
} from "./CommercialAgreementTemplateRepository"

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Reuse verified evidence in the case workspace without creating a signing authorization. */
export async function readCaseSigningReview(
	providerId: string,
	documentId: string,
	reviewerUserId: string
) {
	if (process.env.FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED !== "true") return null
	return db.transaction(async (tx) => {
		let evidence
		try {
			evidence = await readSigningEvidence(tx, providerId, documentId)
		} catch (error) {
			if (error instanceof AgreementTemplateError) return null
			throw error
		}
		const members = await tx
			.select({ id: User.id, label: User.email })
			.from(ProviderUser)
			.innerJoin(User, eq(User.id, ProviderUser.userId))
			.where(eq(ProviderUser.providerId, providerId))
		const representatives = await listRepresentativeAccounts(providerId)
		for (const person of representatives)
			if (!members.some((member) => member.id === person.id)) members.push(person)
		const authorizations = await tx
			.select()
			.from(CommercialAgreementSignerAuthorization)
			.where(
				and(
					eq(CommercialAgreementSignerAuthorization.providerId, providerId),
					eq(CommercialAgreementSignerAuthorization.documentId, documentId),
					eq(CommercialAgreementSignerAuthorization.documentHash, evidence.hash),
					isNull(CommercialAgreementSignerAuthorization.revokedAt),
					gt(CommercialAgreementSignerAuthorization.validUntil, new Date())
				)
			)
		return {
			members: members.filter((member) => member.id !== reviewerUserId),
			authorizations: authorizations
				.filter((row) => members.some((member) => member.id === row.signerUserId))
				.map((row) => ({
					label: members.find((member) => member.id === row.signerUserId)!.label,
					validUntil: row.validUntil,
				})),
		}
	})
}

export async function readSigningEvidence(tx: Tx, providerId: string, documentId: string) {
	const [holder] = await tx
		.select()
		.from(ProviderHolderProfile)
		.where(eq(ProviderHolderProfile.providerId, providerId))
	const [row] = await tx
		.select({
			document: ProviderDocument,
			key: DocumentDefinition.key,
			definitionStatus: DocumentDefinitionVersion.status,
		})
		.from(ProviderDocument)
		.innerJoin(
			DocumentDefinitionVersion,
			eq(ProviderDocument.definitionVersionId, DocumentDefinitionVersion.id)
		)
		.innerJoin(
			DocumentDefinition,
			eq(DocumentDefinitionVersion.definitionId, DocumentDefinition.id)
		)
		.where(and(eq(ProviderDocument.id, documentId), eq(ProviderDocument.providerId, providerId)))
		.for("share")
	const kind = holder?.holderType === "entidad" ? "entity_representative" : "personal_holder"
	const key =
		kind === "entity_representative"
			? "bo.holder.entity_representation"
			: "bo.holder.personal_identity"
	const subject = kind === "entity_representative" ? "legal_entity" : "person"
	if (
		!holder ||
		holder.holderCountry !== "BO" ||
		!["entidad", "persona_natural"].includes(holder.holderType) ||
		!row ||
		row.key !== key ||
		row.definitionStatus !== "published" ||
		row.document.status !== "verified" ||
		!row.document.reviewedBy ||
		!row.document.reviewedAt ||
		!row.document.fileUrl ||
		row.document.subjectType !== subject ||
		row.document.subjectReference !== providerId ||
		(row.document.expiresAt && row.document.expiresAt <= new Date())
	)
		throw new AgreementTemplateError("verified_signing_evidence_required", 422)
	return {
		document: row.document,
		kind,
		hash: commercialSnapshotHash({
			id: row.document.id,
			definitionVersionId: row.document.definitionVersionId,
			fileUrl: row.document.fileUrl,
			metadata: row.document.metadataJson,
			reviewedBy: row.document.reviewedBy,
			reviewedAt: row.document.reviewedAt.toISOString(),
			expiresAt: row.document.expiresAt?.toISOString() ?? null,
			subjectType: row.document.subjectType,
			subjectReference: row.document.subjectReference,
		}),
	}
}

export const signingAuthorizationInputSchema = z.strictObject({
	providerId: z.string().min(1),
	signerUserId: z.string().min(1),
	documentId: z.string().min(1),
	reviewReference: z.string().trim().min(8).max(500),
	validUntil: z.iso.datetime(),
	confirmedAuthority: z.literal(true),
})

/** Called only after a scoped, MFA-protected review. Never inferred from an account role. */
export async function recordSigningAuthorization(input: unknown, reviewerUserId: string) {
	requireAgreementTemplateCatalogue()
	const value = signingAuthorizationInputSchema.parse(input)
	if (reviewerUserId === value.signerUserId)
		throw new AgreementTemplateError("independent_signer_review_required", 403)
	return db.transaction(async (tx) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`signer-authorization:${value.providerId}:${value.signerUserId}`}, 0))`
		)
		const [member] = await tx
			.select()
			.from(ProviderUser)
			.where(
				and(
					eq(ProviderUser.providerId, value.providerId),
					eq(ProviderUser.userId, value.signerUserId)
				)
			)
		if (!member && !(await hasRepresentativeAccess(tx, value.providerId, value.signerUserId)))
			throw new AgreementTemplateError("signer_not_member", 422)
		const evidence = await readSigningEvidence(tx, value.providerId, value.documentId)
		const validUntil = new Date(value.validUntil)
		if (
			validUntil <= new Date() ||
			(evidence.document.expiresAt && validUntil > evidence.document.expiresAt)
		)
			throw new AgreementTemplateError("signer_authorization_expiry_invalid", 422)
		const prior = await tx
			.select()
			.from(CommercialAgreementSignerAuthorization)
			.where(
				and(
					eq(CommercialAgreementSignerAuthorization.providerId, value.providerId),
					eq(CommercialAgreementSignerAuthorization.signerUserId, value.signerUserId)
				)
			)
		const existing = prior.find(
			(row) =>
				!row.revokedAt &&
				row.documentHash === evidence.hash &&
				row.validUntil.getTime() === validUntil.getTime()
		)
		if (existing) return existing
		const [saved] = await tx
			.insert(CommercialAgreementSignerAuthorization)
			.values({
				id: crypto.randomUUID(),
				providerId: value.providerId,
				signerUserId: value.signerUserId,
				documentId: value.documentId,
				documentHash: evidence.hash,
				kind: evidence.kind,
				reviewedByUserId: reviewerUserId,
				reviewReference: value.reviewReference,
				validUntil,
			})
			.returning()
		await tx.insert(AuditEvent).values({
			id: crypto.randomUUID(),
			requestId: crypto.randomUUID(),
			actorUserId: reviewerUserId,
			providerId: value.providerId,
			action: "commercial_agreement.signer_authorized",
			entityType: "CommercialAgreementSignerAuthorization",
			entityId: saved.id,
			riskLevel: "high",
			afterJson: {
				signerUserId: value.signerUserId,
				documentId: value.documentId,
				kind: evidence.kind,
				validUntil: value.validUntil,
			},
		})
		return saved
	})
}

export async function verifySigningAuthorization(
	tx: Tx,
	providerId: string,
	signerUserId: string,
	authorizationId: string
) {
	const [authorization] = await tx
		.select()
		.from(CommercialAgreementSignerAuthorization)
		.where(
			and(
				eq(CommercialAgreementSignerAuthorization.id, authorizationId),
				eq(CommercialAgreementSignerAuthorization.providerId, providerId),
				eq(CommercialAgreementSignerAuthorization.signerUserId, signerUserId)
			)
		)
		.for("share")
	if (!authorization || authorization.revokedAt || authorization.validUntil <= new Date())
		throw new AgreementTemplateError("signer_authorization_required", 422)
	const [member] = await tx
		.select()
		.from(ProviderUser)
		.where(and(eq(ProviderUser.providerId, providerId), eq(ProviderUser.userId, signerUserId)))
	if (!member && !(await hasRepresentativeAccess(tx, providerId, signerUserId)))
		throw new AgreementTemplateError("signer_not_member", 422)
	const evidence = await readSigningEvidence(tx, providerId, authorization.documentId)
	if (evidence.hash !== authorization.documentHash || evidence.kind !== authorization.kind)
		throw new AgreementTemplateError("signer_evidence_changed", 422)
	return authorization
}

export const revokeSigningAuthorizationInputSchema = z.strictObject({
	providerId: z.string().min(1),
	authorizationId: z.string().min(1),
	reason: z.string().trim().min(8).max(500),
})

export async function revokeSigningAuthorization(input: unknown, reviewerUserId: string) {
	requireAgreementTemplateCatalogue()
	const value = revokeSigningAuthorizationInputSchema.parse(input)
	return db.transaction(async (tx) => {
		const [existing] = await tx
			.select()
			.from(CommercialAgreementSignerAuthorization)
			.where(
				and(
					eq(CommercialAgreementSignerAuthorization.id, value.authorizationId),
					eq(CommercialAgreementSignerAuthorization.providerId, value.providerId)
				)
			)
			.for("update")
		if (!existing) throw new AgreementTemplateError("signer_authorization_not_found", 404)
		if (existing.revokedAt) return existing
		const [saved] = await tx
			.update(CommercialAgreementSignerAuthorization)
			.set({
				revokedAt: new Date(),
				revokedByUserId: reviewerUserId,
			})
			.where(eq(CommercialAgreementSignerAuthorization.id, existing.id))
			.returning()
		await tx.insert(AuditEvent).values({
			id: crypto.randomUUID(),
			requestId: crypto.randomUUID(),
			actorUserId: reviewerUserId,
			providerId: value.providerId,
			action: "commercial_agreement.signer_authorization_revoked",
			entityType: "CommercialAgreementSignerAuthorization",
			entityId: existing.id,
			riskLevel: "high",
			afterJson: { reason: value.reason },
		})
		return saved
	})
}
