import { randomUUID } from "node:crypto"

export function tourRehearsalFixture(providerId) {
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(providerId))
		throw Error("Synthetic provider UUID required")
	const ids = Object.fromEntries(
		["product", "variant", "rate", "inventory", "price"].map((key) => [key, randomUUID()])
	)
	return {
		ids,
		calendarSql: `
UPDATE public."RatePlan" SET "isActive" = true WHERE id = '${ids.rate}';
INSERT INTO public."RatePlan" (id,"variantId",name,"isDefault","isActive")
VALUES ('${randomUUID()}','${ids.variant}','Tarifa sintetica alternativa',false,true);
INSERT INTO public."DailyInventory" (id,"variantId",date,"totalInventory","reservedCount")
VALUES ('${randomUUID()}','${ids.variant}',current_date + 8,2,0);`,
		// Draft and disabled sales are deliberate: this fixture is not publication evidence.
		sql: `
INSERT INTO public."Product" (id,name,"productType","providerId","dataClass","publicationState")
VALUES ('${ids.product}','Tour sintetico fase cuatro','Tour','${providerId}','fixture','draft');
INSERT INTO public."Tour" ("productId","experienceFormat","durationMinutes","meetingPointJson","itineraryJson")
VALUES ('${ids.product}','guided_tour',60,'{"synthetic":true,"country":"BO"}','["Recorrido sintetico"]');
INSERT INTO public."Variant" (id,"productId",name,kind,"lifecycleState","salesEnabled")
VALUES ('${ids.variant}','${ids.product}','Salida sintetica','tour_slot','draft',false);
INSERT INTO public."TourSlotProfile" ("variantId","departureTime","maxPax","languageCode","isActive")
VALUES ('${ids.variant}','10:00',2,'es',false);
INSERT INTO public."VariantCapacity" ("variantId","minOccupancy","maxOccupancy","maxAdults")
VALUES ('${ids.variant}',1,2,2);
INSERT INTO public."VariantInventoryConfig" ("variantId","defaultTotalUnits","horizonDays")
VALUES ('${ids.variant}',2,30);
INSERT INTO public."RatePlan" (id,"variantId",name,"isDefault","isActive")
VALUES ('${ids.rate}','${ids.variant}','Tarifa sintetica',true,false);
INSERT INTO public."DailyInventory" (id,"variantId",date,"totalInventory","reservedCount")
VALUES ('${ids.inventory}','${ids.variant}',current_date + 7,2,0);
INSERT INTO public."EffectivePricing" (id,"variantId","ratePlanId",date,"occupancyKey","baseComponent","occupancyAdjustment","ruleAdjustment","finalBasePrice",currency,"computedAt","sourceVersion")
VALUES ('${ids.price}','${ids.variant}','${ids.rate}',current_date + 7,'synthetic-preparation',100,0,0,100,'BOB',now(),'phase-four-preparation');
`,
		verificationSql: `SELECT json_build_object(
 'draft', p."publicationState" = 'draft',
 'fixture', p."dataClass" = 'fixture' AND pr."dataClassification" = 'fixture' AND pr."accountPurpose" = 'internal_qa',
 'salesDisabled', NOT v."salesEnabled" AND NOT r."isActive" AND NOT s."isActive",
 'capacity', d."totalInventory" = 2 AND d."reservedCount" = 0,
 'price', ep."finalBasePrice" = 100 AND ep.currency = 'BOB',
 'noBookings', NOT EXISTS (SELECT 1 FROM public."Booking"),
 'noHolds', NOT EXISTS (SELECT 1 FROM public."Hold"),
 'noPayments', NOT EXISTS (SELECT 1 FROM public."PaymentTransaction"),
 'noDocuments', NOT EXISTS (SELECT 1 FROM public."ProviderDocument")
) FROM public."Product" p
JOIN public."Provider" pr ON pr.id = p."providerId"
JOIN public."Variant" v ON v."productId" = p.id
JOIN public."RatePlan" r ON r."variantId" = v.id
JOIN public."TourSlotProfile" s ON s."variantId" = v.id
JOIN public."DailyInventory" d ON d."variantId" = v.id
JOIN public."EffectivePricing" ep ON ep."variantId" = v.id AND ep."ratePlanId" = r.id
WHERE p.id = '${ids.product}';`,
	}
}

export function assertRehearsalEnvironment(env) {
	for (const key of ["SUPABASE_URL", "SUPABASE_DB_POOLER_URL", "DIRECT_URL"]) {
		const url = new URL(env[key] ?? "")
		if (url.hostname !== "127.0.0.1" || !url.port || (url.username && key === "SUPABASE_URL"))
			throw Error("Explicit loopback destinations required")
		if (
			key === "SUPABASE_URL"
				? url.protocol !== "http:"
				: !["postgres:", "postgresql:"].includes(url.protocol)
		)
			throw Error("Unexpected destination protocol")
	}
	if (
		env.EMAIL_PROVIDER !== "log" ||
		env.FASTT_DOCUMENT_PIPELINE_ENABLED !== "false" ||
		env.FASTT_ENABLE_LIVE_MONEY_MOVEMENT !== "false" ||
		env.LOCAL_QA_AUTH_ENABLED !== "false" ||
		env.FASTT_INTERNAL_AUTH_ALLOWLIST_FALLBACK !== "false"
	)
		throw Error("Rehearsal safety flags required")
	if (
		Object.keys(env).some((key) =>
			/^(R2_|UPSTASH_|REDIS_|RESEND_|BREVO_|STRIPE_|DOCUMENT_ANALYSIS_|VERCEL|FASTT_LIVE_MONEY_APPROVAL)/.test(
				key
			)
		)
	)
		throw Error("External service configuration forbidden")
	return true
}
