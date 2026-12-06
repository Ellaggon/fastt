import { readFileSync } from "node:fs"
import { getUserFromRequest } from "../src/lib/auth/getUserFromRequest"
import postgres from "postgres"

// This child starts with an empty auth cache and an explicitly local environment.
const input = JSON.parse(readFileSync(0, "utf8"))
try {
	if (input.expectedId) {
		const url = process.env.SUPABASE_DB_POOLER_URL!
		if (new URL(url).hostname !== "127.0.0.1") throw new Error("Non-local target denied")
		const sql = postgres(url, { max: 1, connect_timeout: 5 })
		try {
			const rows = await sql`select id from public."User" where id = ${input.expectedId}`
			if (rows.length !== 1) throw new Error("Restored User row missing")
		} finally {
			await sql.end()
		}
	}
	const headers = input.token ? { authorization: `Bearer ${input.token}` } : undefined
	const user = await getUserFromRequest(new Request("http://127.0.0.1/recovery", { headers }))
	if (input.expectedId ? user?.id !== input.expectedId : user !== null) {
		throw new Error("Restored identity assertion failed")
	}
	if (input.expectedRole) {
		const { requireInternalPermission } = await import("../src/lib/auth/internal-authorization")
		const { requireProvider } = await import("../src/lib/auth/requireProvider")
		const request = new Request("http://127.0.0.1/recovery", { headers })
		async function denied(action: () => Promise<unknown>) {
			try {
				await action()
			} catch (error) {
				if (error instanceof Response && error.status === 403) return
				throw error
			}
			throw new Error("Unexpected permission granted")
		}
		if (input.expectedRole === "provider") {
			const provider = await requireProvider(request)
			if (provider.providerId !== input.providerId) throw new Error("Wrong provider")
			await denied(() => requireInternalPermission(request, "internal.admin.access"))
		} else if (input.expectedRole === "administrator") {
			const principal = await requireInternalPermission(request, "internal.admin.access")
			if (principal.mode !== "iam") throw new Error("Allowlist bypass denied")
			await denied(() => requireProvider(request))
		} else throw new Error("Unexpected role")
		await denied(() => requireInternalPermission(request, "payout.release"))
	}
	console.log(JSON.stringify({ passed: true, authenticated: user !== null }))
	process.exit(0)
} catch {
	console.log(JSON.stringify({ passed: false }))
	process.exit(1)
}
