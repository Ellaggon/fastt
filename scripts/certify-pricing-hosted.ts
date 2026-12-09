import { randomUUID } from "node:crypto"
import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { config } from "dotenv"
import postgres from "postgres"

config({ quiet: true })
const mode = process.argv[2]
if (
	!["--seed", "--verify", "--seed-resilience", "--verify-resilience"].includes(mode) ||
	process.env.FASTT_CERTIFY_PRICING_HOSTED !== "authorized"
)
	throw Error("Explicit hosted synthetic certification authorization required")
const stateFile = "artifacts/beta-environments/pricing-hosted-fixture.private.json"
const resilienceCase = process.env.FASTT_PRICING_CERT_CASE ?? "initial"
if (!/^[a-z0-9-]+$/.test(resilienceCase)) throw Error("Invalid resilience case")
const resilienceSuffix = resilienceCase === "initial" ? "" : `-${resilienceCase}`
const resilienceFile = `artifacts/beta-environments/pricing-resilience${resilienceSuffix}-fixture.private.json`
const resilienceResultFile = `artifacts/beta-environments/pricing-resilience${resilienceSuffix}-result.json`
const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL
if (!url || !url.includes("xnbyxtqpediorzplfryh"))
	throw Error("Reviewed operational resource required")
const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 15 })
try {
	if (mode === "--seed") {
		if (existsSync(stateFile)) throw Error("Fixture already exists; inspect instead of duplicating")
		const id = randomUUID()
		const fixture = {
			provider: `pricing-cert-provider-${id}`,
			user: `pricing-cert-user-${id}`,
			product: `pricing-cert-product-${id}`,
			variant: `pricing-cert-variant-${id}`,
			ratePlan: `pricing-cert-rate-${id}`,
			jobs: [] as string[],
			seededAt: new Date().toISOString(),
		}
		const { pricingBulkJobService: service } = await import("../src/container")
		await sql.begin(async (tx) => {
			const [pending] =
				await tx`select count(*)::int as count from "PricingBulkOperationJob" where status in ('queued','running','finalizing')`
			if (pending.count !== 0) throw Error("Unrelated pending work; certification must stop")
			await tx`insert into "User" (id,email) values (${fixture.user},${`pricing-cert-${id}@example.invalid`})`
			await tx`insert into "Provider" (id,"legalName","displayName",status,"accountPurpose","dataClassification") values (${fixture.provider},'SYNTHETIC pricing certification','SYNTHETIC pricing certification','draft','integration_certification','fixture')`
			await tx`insert into "Product" (id,name,"productType","providerId","dataClass","publicationState") values (${fixture.product},'SYNTHETIC non-sellable pricing fixture','hotel',${fixture.provider},'fixture','draft')`
			await tx`insert into "Variant" (id,"productId",kind,name,"lifecycleState","salesEnabled") values (${fixture.variant},${fixture.product},'hotel_room','SYNTHETIC fixture','draft',false)`
			await tx`insert into "RatePlan" (id,"variantId",name,"isActive","isDefault") values (${fixture.ratePlan},${fixture.variant},'SYNTHETIC BOB rate',true,true)`
			await tx`insert into "RatePlanOccupancyPolicy" (id,"ratePlanId","baseAmount","baseCurrency","baseAdults","baseChildren","extraAdultMode","extraAdultValue","childMode","childValue",currency,"effectiveFrom","effectiveTo") values (${`policy-${id}`},${fixture.ratePlan},100,'BOB',2,0,'fixed',0,'fixed',0,'BOB','2020-01-01','2100-12-31')`
		})
		// Persist identifiers before enqueue so partial failures can be inspected safely.
		writeFileSync(stateFile, JSON.stringify(fixture, null, 2), { mode: 0o600, flag: "wx" })
		for (const [index, operationMode] of ["preview", "apply"].entries()) {
			const result = await service.enqueue({
				providerId: fixture.provider,
				requestedByUserId: fixture.user,
				input: {
					ratePlanIds: [fixture.ratePlan],
					mode: operationMode as "preview" | "apply",
					idempotencyKey: `hosted-cert-${id}-${index}`,
					operation: {
						type: "percentage",
						value: 10,
						conditions: {
							currency: "BOB",
							dateFrom: "2030-01-10",
							dateTo: "2030-01-11",
							previewFrom: "2030-01-10",
							previewDays: 2,
						},
					},
				},
			})
			fixture.jobs.push(result.job.id)
			writeFileSync(stateFile, JSON.stringify(fixture, null, 2), { mode: 0o600 })
		}
		console.log(
			JSON.stringify({
				seeded: true,
				synthetic: true,
				sellable: false,
				queuedJobs: fixture.jobs.length,
				workerInvokedLocally: false,
			})
		)
	} else if (mode === "--seed-resilience") {
		const recoveryFile = resilienceFile
		if (existsSync(recoveryFile)) throw Error("Resilience fixture already exists")
		const fixture = JSON.parse(readFileSync(stateFile, "utf8"))
		const [provider] = await sql`select "dataClassification", "accountPurpose" from "Provider" where id=${fixture.provider}`
		if (provider?.dataClassification !== "fixture" || provider.accountPurpose !== "integration_certification")
			throw Error("Synthetic provider required")
		const [pending] = await sql`select count(*)::int as count from "PricingBulkOperationJob" where status in ('queued','running','finalizing')`
		if (pending.count !== 0) throw Error("Pending work must be reviewed first")
		const recovery = { provider: fixture.provider, jobs: [] as string[], preparedAt: new Date().toISOString(), releasedAt: null as string | null }
		writeFileSync(recoveryFile, JSON.stringify(recovery, null, 2), { mode: 0o600, flag: "wx" })
		const { pricingBulkJobService: service } = await import("../src/container")
		for (let index = 0; index < 6; index++) {
			const result = await service.enqueue({
				providerId: fixture.provider,
				requestedByUserId: fixture.user,
				input: {
					ratePlanIds: [fixture.ratePlan], mode: "preview",
					idempotencyKey: `hosted-resilience-${resilienceCase}-${fixture.provider}-${index}`,
					operation: { type: "percentage", value: 1, conditions: {
						currency: "BOB", dateFrom: "2030-02-10", dateTo: "2030-02-11",
						previewFrom: "2030-02-10", previewDays: 2,
					} },
				},
			})
			recovery.jobs.push(result.job.id)
			writeFileSync(recoveryFile, JSON.stringify(recovery, null, 2), { mode: 0o600 })
			await sql`update "PricingBulkOperationJob" set "runAfter"=CURRENT_TIMESTAMP + interval '10 minutes' where id=${result.job.id} and "providerId"=${fixture.provider} and status='queued'`
		}
		await sql.begin(async (tx) => {
			const jobs = await tx`select id,status from "PricingBulkOperationJob" where id=any(${recovery.jobs}) and "providerId"=${fixture.provider} for update`
			if (jobs.length !== 6 || jobs.some((job) => job.status !== "queued")) throw Error("Fixture raced a worker; inspect before fault injection")
			// Only this synthetic job simulates a worker lost before its first item finished.
			await tx`update "PricingBulkOperationJob" set status='running', "lockedAt"=CURRENT_TIMESTAMP - interval '20 minutes', "lockedBy"='synthetic-interrupted-worker', "startedAt"=CURRENT_TIMESTAMP, "pendingItems"=0, "runningItems"=1 where id=${recovery.jobs[0]} and "providerId"=${fixture.provider}`
			await tx`update "PricingBulkOperationItem" set status='running' where "jobId"=${recovery.jobs[0]} and status='queued'`
			await tx`update "PricingBulkOperationJob" set "runAfter"=CURRENT_TIMESTAMP where id=any(${recovery.jobs}) and "providerId"=${fixture.provider}`
		})
		recovery.releasedAt = new Date().toISOString()
		writeFileSync(recoveryFile, JSON.stringify(recovery, null, 2), { mode: 0o600 })
		console.log(JSON.stringify({ seeded: true, synthetic: true, previewOnly: true, queuedOrInterruptedJobs: 6, expiredLeases: 1, workerInvokedLocally: false }))
	} else if (mode === "--verify-resilience") {
		const fixture = JSON.parse(readFileSync(resilienceFile, "utf8"))
		const jobs = await sql`select status,attempts,"startedAt","finishedAt","finalErrorCode" from "PricingBulkOperationJob" where id=any(${fixture.jobs}) and "providerId"=${fixture.provider}`
		const items = await sql`select status,attempts,"errorCode" from "PricingBulkOperationItem" where "jobId"=any(${fixture.jobs})`
		const [recovered] = await sql`select status,attempts from "PricingBulkOperationJob" where id=${fixture.jobs[0]} and "providerId"=${fixture.provider}`
		const allCompleted = jobs.length === 6 && jobs.every((job) => job.status === "succeeded")
		const report = { observedAt: new Date().toISOString(), synthetic: true, releasedAt: fixture.releasedAt, jobs, items,
			workerInvokedLocally: false,
			completionLatencyMs: allCompleted ? Math.max(...jobs.map((job) => new Date(job.finishedAt).getTime())) - new Date(fixture.releasedAt).getTime() : null,
			latencyScope: "fixture release through completion of all six jobs",
			leaseRecoveryPassed: recovered?.status === "succeeded" && recovered.attempts >= 1,
			passed: allCompleted && items.length === 6 && items.every((item) => item.status === "succeeded") && recovered?.attempts >= 1,
			limitations: ["Simulates an expired worker lease; not a restart of Vercel infrastructure", "Does not verify delivery of alerts"],
		}
		writeFileSync(resilienceResultFile, JSON.stringify(report, null, 2), { mode: 0o600 })
		console.log(JSON.stringify(report))
	} else {
		const fixture = JSON.parse(readFileSync(stateFile, "utf8"))
		const jobs =
			await sql`select status,"operationType",attempts,"startedAt","finishedAt","finalErrorCode" from "PricingBulkOperationJob" where id = any(${fixture.jobs}) and "providerId"=${fixture.provider}`
		const items =
			await sql`select status,attempts,"errorCode","ruleId" is not null as "ruleCreated" from "PricingBulkOperationItem" where "jobId" = any(${fixture.jobs})`
		const report = {
			observedAt: new Date().toISOString(),
			synthetic: true,
			jobs,
			items,
			passed:
				jobs.length === 2 &&
				jobs.every((j) => j.status === "succeeded") &&
				items.length === 2 &&
				items.every((i) => i.status === "succeeded"),
		}
		writeFileSync(
			"artifacts/beta-environments/pricing-hosted-result.json",
			JSON.stringify(report, null, 2),
			{ mode: 0o600 }
		)
		console.log(JSON.stringify(report))
	}
} finally {
	await sql.end()
}
// The application container also owns a pooled connection; this one-shot CLI is complete.
process.exit(0)
