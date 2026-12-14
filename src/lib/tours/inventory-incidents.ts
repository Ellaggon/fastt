import { db, sql } from "@/shared/infrastructure/db/compat"

export const tourInventoryIncidentsEnabled = () =>
	process.env.FASTT_TOUR_INVENTORY_INCIDENTS_ENABLED === "true"

export async function recordMissingTourAvailability(input: {
	variantId: string
	ratePlanId: string
	date: string
}): Promise<boolean> {
	const rows = await db.execute(sql`
		INSERT INTO "TourInventoryIncident" ("variantId", "departureDate")
		SELECT v.id, d.date FROM "Variant" v
		JOIN "Product" p ON p.id = v."productId"
		JOIN "RatePlan" r ON r."variantId" = v.id AND r.id = ${input.ratePlanId} AND r."isActive"
		JOIN "DailyInventory" d ON d."variantId" = v.id AND d.date = ${input.date}::date
		WHERE v.id = ${input.variantId} AND v.kind = 'tour_slot' AND v."salesEnabled"
		  AND p."publicationState" = 'published' AND d.date >= current_date
		  AND d."totalInventory" > d."reservedCount"
		  AND NOT EXISTS (SELECT 1 FROM "EffectiveAvailability" a
		    WHERE a."variantId" = v.id AND a.date = d.date)
		  AND NOT EXISTS (SELECT 1 FROM "EffectiveRestriction" e
		    WHERE e."variantId" = v.id AND e."ratePlanId" = r.id AND e.date = d.date AND e."stopSell")
		ON CONFLICT ("variantId", "departureDate") DO UPDATE SET
		  "attempts" = "TourInventoryIncident"."attempts" + 1, "lastSeenAt" = now()
		RETURNING "attempts"
	`)
	return rows.length > 0
}

export async function listTourInventoryIncidents() {
	return (await db.execute(sql`
		SELECT p.name AS tour, v.name AS departure, i."departureDate"::text AS date,
		       i.attempts, i."lastSeenAt"::text AS "lastSeenAt"
		FROM "TourInventoryIncident" i
		JOIN "Variant" v ON v.id = i."variantId"
		JOIN "Product" p ON p.id = v."productId"
		WHERE i."departureDate" >= current_date
		  AND NOT EXISTS (SELECT 1 FROM "EffectiveAvailability" a
		    WHERE a."variantId" = i."variantId" AND a.date = i."departureDate")
		ORDER BY i."departureDate", i."lastSeenAt" DESC
		LIMIT 50
	`)) as { tour: string; departure: string; date: string; attempts: number; lastSeenAt: string }[]
}
