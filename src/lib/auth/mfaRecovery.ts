import {
	and,
	db,
	eq,
	gt,
	inArray,
	sql,
	Provider,
	ProviderInvitation,
	ProviderSupportMessage,
	ProviderSupportRequest,
	ProviderUser,
} from "@/shared/infrastructure/db/compat"
import {
	createProviderSupport,
	parseSupportKey,
	ProviderSupportError,
} from "@/lib/provider-support"

// A recovery request is support intake, never authority to delete an MFA factor.
export const MFA_RECOVERY_MESSAGE =
	"Solicito recuperar el acceso al autenticador de mi cuenta Fastt porque ya no dispongo de sus códigos. Esta solicitud no autoriza por sí sola a desactivar MFA ni acredita mi identidad."

export async function listMfaRecoveryProviders(user: { id: string; email: string }) {
	const memberships = await db
		.select({ id: Provider.id, name: Provider.displayName })
		.from(ProviderUser)
		.innerJoin(Provider, eq(Provider.id, ProviderUser.providerId))
		.where(eq(ProviderUser.userId, user.id))
	const representatives = await db
		.select({ id: Provider.id, name: Provider.displayName })
		.from(ProviderInvitation)
		.innerJoin(Provider, eq(Provider.id, ProviderInvitation.providerId))
		.where(
			and(
				sql`lower(${ProviderInvitation.email}) = ${user.email.toLowerCase()}`,
				eq(ProviderInvitation.role, "agreement_signer"),
				inArray(ProviderInvitation.status, ["pending", "accepted"]),
				gt(ProviderInvitation.expiresAt, new Date())
			)
		)
	return [...new Map([...memberships, ...representatives].map((row) => [row.id, row])).values()]
}

export async function listOwnMfaRecoveryRequests(userId: string) {
	const requests = await db
		.select({ request: ProviderSupportRequest })
		.from(ProviderSupportRequest)
		.innerJoin(
			ProviderSupportMessage,
			and(
				eq(ProviderSupportMessage.requestId, ProviderSupportRequest.id),
				eq(ProviderSupportMessage.body, MFA_RECOVERY_MESSAGE),
				eq(ProviderSupportMessage.authorUserId, userId)
			)
		)
		.where(eq(ProviderSupportRequest.createdByUserId, userId))
		.orderBy(sql`${ProviderSupportRequest.createdAt} DESC`)
		.limit(10)
	if (!requests.length) return []
	const messages = await db
		.select()
		.from(ProviderSupportMessage)
		.where(
			inArray(
				ProviderSupportMessage.requestId,
				requests.map(({ request }) => request.id)
			)
		)
		.orderBy(sql`${ProviderSupportMessage.createdAt} ASC`)
		.limit(200)
	return requests.map((row) => ({
		...row,
		messages: messages.filter(
			(message) => message.requestId === row.request.id && message.body !== MFA_RECOVERY_MESSAGE
		),
	}))
}

export async function requestMfaRecovery(input: {
	user: { id: string; email: string }
	providerId: string
	requestKey: string
	confirmed: boolean
}) {
	if (!input.confirmed) throw new ProviderSupportError("confirmation_required", 422)
	const requestKey = parseSupportKey(input.requestKey)
	const providers = await listMfaRecoveryProviders(input.user)
	if (!providers.some((provider) => provider.id === input.providerId))
		throw new ProviderSupportError("forbidden", 403)
	const previous = await listOwnMfaRecoveryRequests(input.user.id)
	const pending = previous.find(
		({ request }) => request.providerId === input.providerId && request.status !== "resolved"
	)
	if (pending) return { id: pending.request.id, created: false }
	return createProviderSupport({
		providerId: input.providerId,
		userId: input.user.id,
		topic: "other",
		line: "account",
		body: MFA_RECOVERY_MESSAGE,
		requestKey,
	})
}
