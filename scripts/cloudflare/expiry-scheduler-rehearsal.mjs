export async function recordScheduledExpiryRehearsal(controller, bucket) {
	const scheduledAt = new Date(controller.scheduledTime).toISOString()
	const day = scheduledAt.slice(0, 10)
	const record = {
		scheduledAt,
		scenario: "synthetic-tour-expiry",
		documents: ["synthetic-guide", "synthetic-operator"],
		emailsSent: 0,
	}
	const created = await bucket.put(
		`rehearsal/expiry-scheduler/${day}.json`,
		JSON.stringify(record),
		{
			onlyIf: new Headers({ "If-None-Match": "*" }),
			httpMetadata: { contentType: "application/json" },
		}
	)
	return { ...record, result: created ? "recorded" : "duplicate_skipped" }
}

export default {
	async scheduled(controller, env) {
		if (controller.scheduledTime < Date.parse(env.REHEARSAL_START_AT)) return
		if (env.REHEARSAL_MODE !== "synthetic-only") throw new Error("Invalid rehearsal mode")
		console.log(JSON.stringify(await recordScheduledExpiryRehearsal(controller, env.REHEARSAL_R2)))
	},
}
