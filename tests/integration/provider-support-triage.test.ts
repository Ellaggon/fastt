import { afterEach, describe, expect, it } from "vitest"
import { sql } from "drizzle-orm"
import { writeFileSync } from "node:fs"
import { db, User, Product, Variant, RatePlan, Booking } from "@/shared/infrastructure/db/compat"
import { createProviderSupport } from "@/lib/provider-support"
import {
	changeSupportTriage,
	listSupportTriage,
	parseTriageCommand,
} from "@/lib/provider-support-triage"
import { POST } from "@/pages/api/admin/support/[requestId]/triage"
import { upsertProvider } from "../test-support/catalog-db-test-data"

const originalEnv = { ...process.env }
const originalFetch = globalThis.fetch
afterEach(() => {
	globalThis.fetch = originalFetch
	for (const key of [
		"FASTT_SUPPORT_TRIAGE_ENABLED",
		"SUPABASE_URL",
		"SUPABASE_ANON_KEY",
		"INTERNAL_ADMIN_EMAILS",
		"FASTT_INTERNAL_AUTH_ALLOWLIST_FALLBACK",
	]) {
		if (originalEnv[key] === undefined) delete process.env[key]
		else process.env[key] = originalEnv[key]
	}
})

describe("support triage isolated persistence", () => {
	it("guards permissions, versions, assignment, booking ownership and compatible concurrent retries", async () => {
		process.env.FASTT_SUPPORT_TRIAGE_ENABLED = "true"
		const providerId = crypto.randomUUID(),
			otherProviderId = crypto.randomUUID()
		const ownerEmail = `owner-${providerId}@example.com`
		await upsertProvider({ id: providerId, ownerEmail })
		await upsertProvider({ id: otherProviderId, ownerEmail: `other-${providerId}@example.com` })
		const actor = crypto.randomUUID(),
			otherActor = crypto.randomUUID()
		const adminEmail = `operator-${actor}@example.com`
		await db.insert(User).values([
			{ id: actor, email: adminEmail },
			{ id: otherActor, email: `operator-${otherActor}@example.com` },
		])
		const created = await createProviderSupport({
			providerId,
			userId: `user_${ownerEmail}`,
			topic: "other",
			line: "tour",
			body: "Incidencia sintetica sin actividad ni cobros reales.",
			requestKey: crypto.randomUUID(),
		})
		const requestId = created.id
		process.env.SUPABASE_URL = "https://supabase.test"
		process.env.SUPABASE_ANON_KEY = "sb_publishable_test"
		process.env.INTERNAL_ADMIN_EMAILS = adminEmail
		process.env.FASTT_INTERNAL_AUTH_ALLOWLIST_FALLBACK = "true"
		globalThis.fetch = (async (_input, init) => {
			const token = new Headers(init?.headers).get("authorization")
			return token === "Bearer admin"
				? Response.json({ id: actor, email: adminEmail })
				: token === "Bearer provider"
					? Response.json({ id: `user_${ownerEmail}`, email: ownerEmail })
					: new Response(null, { status: 401 })
		}) as typeof fetch
		const send = (
			token: string,
			fields: Record<string, string>,
			origin = "http://localhost:4321"
		) => {
			const form = new FormData()
			Object.entries(fields).forEach(([key, value]) => form.set(key, value))
			return POST({
				params: { requestId },
				request: new Request(`http://localhost:4321/api/admin/support/${requestId}/triage`, {
					method: "POST",
					headers: { cookie: `sb-access-token=${token}`, origin, accept: "application/json" },
					body: form,
				}),
			} as any)
		}
		const fields = {
			command: "priority",
			priority: "urgent",
			revision: "0",
			requestKey: crypto.randomUUID(),
		}
		expect((await send("provider", fields)).status).toBe(403)
		expect((await send("admin", fields, "https://untrusted.example")).status).toBe(403)
		expect((await send("admin", { ...fields, priority: "unknown" })).status).toBe(422)
		const retry = await Promise.all([send("admin", fields), send("admin", fields)])
		expect(retry.map((response) => response.status)).toEqual([200, 200])
		expect((await listSupportTriage([requestId]))[0]).toMatchObject({
			priority: "urgent",
			revision: 1,
			assigneeUserId: null,
		})
		expect((await send("admin", { ...fields, priority: "normal" })).status).toBe(409)
		expect((await send("admin", { ...fields, requestKey: crypto.randomUUID() })).status).toBe(409)
		const command = (action: string, revision: number, who = actor, bookingId?: string) =>
			changeSupportTriage({
				requestId,
				actorUserId: who,
				expectedRevision: revision,
				requestKey: crypto.randomUUID(),
				command: parseTriageCommand(action, "normal", bookingId),
			})
		await command("claim", 1)
		await expect(command("claim", 2, otherActor)).rejects.toMatchObject({
			code: "assigned_to_other_operator",
		})
		await expect(command("release", 2, otherActor)).rejects.toMatchObject({
			code: "assigned_to_other_operator",
		})
		await command("release", 2)
		expect((await listSupportTriage([requestId]))[0]).toMatchObject({
			revision: 3,
			assigneeUserId: null,
		})
		await expect(command("link_booking", 3, actor, crypto.randomUUID())).rejects.toMatchObject({
			code: "booking_not_found",
		})
		const product = crypto.randomUUID(),
			variant = crypto.randomUUID(),
			rate = crypto.randomUUID()
		await db.insert(Product).values({
			id: product,
			name: "Ensayo soporte",
			productType: "Tour",
			providerId,
			dataClass: "fixture",
			publicationState: "draft",
		})
		await db
			.insert(Variant)
			.values({ id: variant, productId: product, name: "Ensayo", kind: "tour_slot" })
		await db.insert(RatePlan).values({ id: rate, variantId: variant, name: "Ensayo" })
		const ownBooking = crypto.randomUUID(),
			foreignBooking = crypto.randomUUID()
		await db.insert(Booking).values([
			{
				id: ownBooking,
				providerId,
				ratePlanId: rate,
				checkInDate: "2030-01-01",
				checkOutDate: "2030-01-02",
				totalAmount: 100,
				currency: "BOB",
			},
			{
				id: foreignBooking,
				providerId: otherProviderId,
				ratePlanId: rate,
				checkInDate: "2030-01-01",
				checkOutDate: "2030-01-02",
				totalAmount: 100,
				currency: "BOB",
			},
		])
		await expect(command("link_booking", 3, actor, foreignBooking)).rejects.toMatchObject({
			code: "booking_not_found",
		})
		await command("link_booking", 3, actor, ownBooking)
		expect((await listSupportTriage([requestId]))[0]).toMatchObject({
			bookingId: ownBooking,
			revision: 4,
		})
		const events = await db.execute(
			sql`select count(*)::int as count from "ProviderSupportTriageEvent" where "requestId"=${requestId}`
		)
		expect(events[0].count).toBe(4)
		const booking = await db.execute(
			sql`select status, "totalAmount" from "Booking" where id=${ownBooking}`
		)
		expect(booking[0]).toMatchObject({ status: "draft", totalAmount: "100.00" })
		if (process.env.FASTT_SUPPORT_REVIEW_FIXTURE_FILE) {
			writeFileSync(
				process.env.FASTT_SUPPORT_REVIEW_FIXTURE_FILE,
				JSON.stringify({
					requestId,
					actor,
					adminEmail,
					ownerEmail,
					ownerId: `user_${ownerEmail}`,
					ownBooking,
					variant,
				}),
				{ mode: 0o600 }
			)
		}
		process.env.FASTT_SUPPORT_TRIAGE_ENABLED = "false"
		expect(await listSupportTriage([requestId])).toEqual([])
		expect((await send("admin", fields)).status).toBe(404)
	}, 90_000)
})
