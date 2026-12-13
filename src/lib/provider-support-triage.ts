import { sql } from "drizzle-orm"
import { db } from "@/shared/infrastructure/db/compat"
import { ProviderSupportError } from "@/lib/provider-support"

export const supportPriorities = { normal: "Normal", high: "Alta", urgent: "Urgente" } as const
export type SupportPriority = keyof typeof supportPriorities
export type SupportTriage = {
	requestId: string
	priority: SupportPriority
	assigneeUserId: string | null
	bookingId: string | null
	assigneeLabel?: string | null
	revision: number
}
export function supportTriageEnabled() {
	return process.env.FASTT_SUPPORT_TRIAGE_ENABLED === "true"
}
export function parseTriageCommand(value: unknown, priority: unknown, bookingId?: unknown) {
	if (
		value === "link_booking" &&
		typeof bookingId === "string" &&
		/^[a-zA-Z0-9_-]{1,150}$/.test(bookingId)
	)
		return { action: "link_booking", bookingId } as const
	if (value === "claim" || value === "release") return { action: value } as const
	if (
		value === "priority" &&
		typeof priority === "string" &&
		Object.hasOwn(supportPriorities, priority)
	)
		return { action: "priority", priority: priority as SupportPriority } as const
	throw new ProviderSupportError("invalid_triage_command", 422)
}
export function parseTriageRevision(value: unknown) {
	if (typeof value !== "string" || !/^(0|[1-9]\d{0,8})$/.test(value))
		throw new ProviderSupportError("invalid_revision", 422)
	return Number(value)
}
export async function listSupportTriage(requestIds: string[]): Promise<SupportTriage[]> {
	if (!supportTriageEnabled() || !requestIds.length) return []
	return (await db.execute(sql`select t."requestId", t.priority, t."assigneeUserId", t."bookingId", t.revision,
		coalesce(nullif(trim(concat_ws(' ', u."firstName", u."lastName")), ''), u.email) as "assigneeLabel"
		from "ProviderSupportTriage" t left join "User" u on u.id=t."assigneeUserId" where t."requestId" in (${sql.join(
			requestIds.map((id) => sql`${id}`),
			sql`, `
		)})`)) as unknown as SupportTriage[]
}

export type SupportTriageHistory = {
	id: string
	action: string
	priority: SupportPriority | null
	actorLabel: string
	createdAt: Date
}
export async function listSupportTriageHistory(requestId: string): Promise<SupportTriageHistory[]> {
	if (!supportTriageEnabled()) return []
	return (await db.execute(sql`select e.id, e.command->>'action' as action,
		e.command->>'priority' as priority,
		coalesce(nullif(trim(concat_ws(' ', u."firstName", u."lastName")), ''), u.email) as "actorLabel",
		e."createdAt" from "ProviderSupportTriageEvent" e join "User" u on u.id=e."actorUserId"
		where e."requestId"=${requestId} order by e."createdAt" desc, e.id desc limit 50`)) as unknown as SupportTriageHistory[]
}
export async function changeSupportTriage(input: {
	requestId: string
	actorUserId: string
	requestKey: string
	expectedRevision: number
	command: ReturnType<typeof parseTriageCommand>
}) {
	if (!supportTriageEnabled()) throw new ProviderSupportError("triage_disabled", 404)
	return db.transaction(async (tx) => {
		const requests = await tx.execute(
			sql`select id, "providerId" from "ProviderSupportRequest" where id=${input.requestId} for update`
		)
		if (!requests.length) throw new ProviderSupportError("not_found", 404)
		const previous =
			await tx.execute(sql`select "actorUserId", command, "after" from "ProviderSupportTriageEvent"
			where "requestId"=${input.requestId} and "requestKey"=${input.requestKey}`)
		const command = { ...input.command, expectedRevision: input.expectedRevision }
		if (previous[0]) {
			const old = previous[0].command as typeof command
			const canonical = (value: object) => JSON.stringify(value, Object.keys(value).sort())
			if (previous[0].actorUserId !== input.actorUserId || canonical(old) !== canonical(command))
				throw new ProviderSupportError("idempotency_conflict", 409)
			return previous[0].after as SupportTriage
		}
		await tx.execute(
			sql`insert into "ProviderSupportTriage" ("requestId") values (${input.requestId}) on conflict do nothing`
		)
		const rows =
			await tx.execute(sql`select "requestId", priority, "assigneeUserId", "bookingId", revision
			from "ProviderSupportTriage" where "requestId"=${input.requestId}`)
		const before = rows[0] as SupportTriage
		if (before.revision !== input.expectedRevision)
			throw new ProviderSupportError("triage_changed", 409)
		if (
			(command.action === "claim" || command.action === "release") &&
			before.assigneeUserId &&
			before.assigneeUserId !== input.actorUserId
		)
			throw new ProviderSupportError("assigned_to_other_operator", 409)
		if (command.action === "link_booking") {
			const bookings = await tx.execute(sql`select id from "Booking" where id=${command.bookingId}
				and "providerId"=${requests[0].providerId}`)
			if (!bookings.length) throw new ProviderSupportError("booking_not_found", 404)
			if (before.bookingId && before.bookingId !== command.bookingId)
				throw new ProviderSupportError("booking_already_linked", 409)
		}
		const after: SupportTriage = {
			...before,
			priority: command.action === "priority" ? command.priority : before.priority,
			assigneeUserId:
				command.action === "claim"
					? input.actorUserId
					: command.action === "release"
						? null
						: before.assigneeUserId,
			bookingId: command.action === "link_booking" ? command.bookingId : before.bookingId,
			revision: before.revision + 1,
		}
		await tx.execute(sql`update "ProviderSupportTriage" set priority=${after.priority},
			"assigneeUserId"=${after.assigneeUserId}, "bookingId"=${after.bookingId}, revision=${after.revision}, "updatedAt"=now()
			where "requestId"=${input.requestId}`)
		await tx.execute(sql`insert into "ProviderSupportTriageEvent"
			(id, "requestId", "actorUserId", "requestKey", command, "before", "after") values
			(${crypto.randomUUID()}, ${input.requestId}, ${input.actorUserId}, ${input.requestKey},
			${JSON.stringify(command)}::jsonb, ${JSON.stringify(before)}::jsonb, ${JSON.stringify(after)}::jsonb)`)
		return after
	})
}
