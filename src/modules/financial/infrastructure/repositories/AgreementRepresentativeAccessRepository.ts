import { z } from "zod"
import {
	and,
	db,
	eq,
	gt,
	sql,
	AuditEvent,
	Provider,
	ProviderInvitation,
	User,
} from "@/shared/infrastructure/db/compat"
import { createProviderInvitationToken } from "@/lib/provider-invitations"
import {
	AgreementTemplateError,
	requireAgreementTemplateCatalogue,
} from "./CommercialAgreementTemplateRepository"

// These links never create ProviderUser membership or operational permissions.
export const AGREEMENT_ACCESS_ROLE = "agreement_signer"
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
export const representativeAccessSchema = z.strictObject({
	providerId: z.string().min(1),
	email: z.email().trim().toLowerCase(),
	confirmed: z.literal(true),
})

export async function createRepresentativeAccess(input: unknown, reviewerUserId: string) {
	requireAgreementTemplateCatalogue()
	const value = representativeAccessSchema.parse(input)
	return db.transaction(async (tx) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`agreement-access:${value.providerId}:${value.email}`}, 0))`
		)
		const [provider] = await tx
			.select({ id: Provider.id })
			.from(Provider)
			.where(eq(Provider.id, value.providerId))
		const [account] = await tx
			.select({ id: User.id })
			.from(User)
			.where(sql`lower(${User.email}) = ${value.email}`)
		if (!provider || !account)
			throw new AgreementTemplateError("representative_account_required", 422)
		if (account.id === reviewerUserId)
			throw new AgreementTemplateError("independent_signer_review_required", 403)
		const existing = await tx
			.select()
			.from(ProviderInvitation)
			.where(
				and(
					eq(ProviderInvitation.providerId, value.providerId),
					eq(ProviderInvitation.email, value.email),
					eq(ProviderInvitation.role, AGREEMENT_ACCESS_ROLE),
					gt(ProviderInvitation.expiresAt, new Date())
				)
			)
		const confirmed =
			existing.some((row) => row.status === "accepted") &&
			(await hasRepresentativeAccess(tx, value.providerId, account.id))
		const reusable = existing.find(
			(row) => row.status === "pending" || (row.status === "accepted" && confirmed)
		)
		if (reusable) return reusable
		const [link] = await tx
			.insert(ProviderInvitation)
			.values({
				id: crypto.randomUUID(),
				providerId: value.providerId,
				email: value.email,
				role: AGREEMENT_ACCESS_ROLE,
				status: "pending",
				token: createProviderInvitationToken(),
				invitedBy: reviewerUserId,
				expiresAt: new Date(Date.now() + 14 * 86400000),
			})
			.returning()
		await tx.insert(AuditEvent).values({
			id: crypto.randomUUID(),
			requestId: crypto.randomUUID(),
			actorUserId: reviewerUserId,
			providerId: value.providerId,
			action: "commercial_agreement.access_requested",
			entityType: "ProviderInvitation",
			entityId: link.id,
			riskLevel: "high",
			afterJson: { scope: "agreements_only", accountUserId: account.id },
		})
		return link
	})
}

export async function confirmRepresentativeAccess(
	token: string,
	user: { id: string; email: string }
) {
	requireAgreementTemplateCatalogue()
	return db.transaction(async (tx) => {
		const [link] = await tx
			.select()
			.from(ProviderInvitation)
			.where(
				and(eq(ProviderInvitation.token, token), eq(ProviderInvitation.role, AGREEMENT_ACCESS_ROLE))
			)
			.for("update")
		if (
			!link ||
			link.email.toLowerCase() !== user.email.toLowerCase() ||
			link.expiresAt <= new Date() ||
			!["pending", "accepted"].includes(link.status)
		)
			throw new AgreementTemplateError("representative_access_unavailable", 403)
		if (link.status === "accepted") {
			if (!(await hasRepresentativeAccess(tx, link.providerId, user.id)))
				throw new AgreementTemplateError("representative_access_unavailable", 403)
			return link
		}
		const [saved] = await tx
			.update(ProviderInvitation)
			.set({ status: "accepted", acceptedAt: new Date(), updatedAt: new Date() })
			.where(eq(ProviderInvitation.id, link.id))
			.returning()
		await tx.insert(AuditEvent).values({
			id: crypto.randomUUID(),
			requestId: crypto.randomUUID(),
			actorUserId: user.id,
			providerId: link.providerId,
			action: "commercial_agreement.access_confirmed",
			entityType: "ProviderInvitation",
			entityId: link.id,
			riskLevel: "high",
			afterJson: { scope: "agreements_only" },
		})
		return saved
	})
}

export async function hasRepresentativeAccess(tx: Tx, providerId: string, userId: string) {
	const [link] = await tx
		.select({ id: ProviderInvitation.id })
		.from(ProviderInvitation)
		.innerJoin(User, sql`lower(${User.email}) = lower(${ProviderInvitation.email})`)
		.innerJoin(
			AuditEvent,
			and(
				eq(AuditEvent.entityId, ProviderInvitation.id),
				eq(AuditEvent.action, "commercial_agreement.access_confirmed"),
				eq(AuditEvent.actorUserId, User.id)
			)
		)
		.where(
			and(
				eq(User.id, userId),
				eq(ProviderInvitation.providerId, providerId),
				eq(ProviderInvitation.role, AGREEMENT_ACCESS_ROLE),
				eq(ProviderInvitation.status, "accepted"),
				sql`${ProviderInvitation.acceptedAt} IS NOT NULL`,
				gt(ProviderInvitation.expiresAt, new Date())
			)
		)
		.for("share")
	return Boolean(link)
}

export async function listRepresentativeAccounts(providerId: string) {
	return db
		.select({ id: User.id, label: User.email })
		.from(ProviderInvitation)
		.innerJoin(User, sql`lower(${User.email}) = lower(${ProviderInvitation.email})`)
		.innerJoin(
			AuditEvent,
			and(
				eq(AuditEvent.entityId, ProviderInvitation.id),
				eq(AuditEvent.action, "commercial_agreement.access_confirmed"),
				eq(AuditEvent.actorUserId, User.id)
			)
		)
		.where(
			and(
				eq(ProviderInvitation.providerId, providerId),
				eq(ProviderInvitation.role, AGREEMENT_ACCESS_ROLE),
				eq(ProviderInvitation.status, "accepted"),
				sql`${ProviderInvitation.acceptedAt} IS NOT NULL`,
				gt(ProviderInvitation.expiresAt, new Date())
			)
		)
}

export async function revokeRepresentativeAccess(
	providerId: string,
	linkId: string,
	reviewerUserId: string
) {
	requireAgreementTemplateCatalogue()
	return db.transaction(async (tx) => {
		const [link] = await tx
			.select()
			.from(ProviderInvitation)
			.where(
				and(
					eq(ProviderInvitation.id, linkId),
					eq(ProviderInvitation.providerId, providerId),
					eq(ProviderInvitation.role, AGREEMENT_ACCESS_ROLE)
				)
			)
			.for("update")
		if (!link) throw new AgreementTemplateError("representative_access_unavailable", 404)
		if (link.status === "canceled") return
		await tx
			.update(ProviderInvitation)
			.set({ status: "canceled", updatedAt: new Date() })
			.where(eq(ProviderInvitation.id, link.id))
		await tx.insert(AuditEvent).values({
			id: crypto.randomUUID(),
			requestId: crypto.randomUUID(),
			actorUserId: reviewerUserId,
			providerId,
			action: "commercial_agreement.access_revoked",
			entityType: "ProviderInvitation",
			entityId: link.id,
			riskLevel: "high",
		})
	})
}
