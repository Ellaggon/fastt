import { createHash, timingSafeEqual } from "node:crypto"
import type { APIRoute } from "astro"
import { requireInternalPermission } from "@/lib/auth/internal-authorization"
import { readPostgresDatabaseEnv } from "@/shared/infrastructure/db/env"

const fingerprint = (kind: string, value: string) =>
	`${kind}_${createHash("sha256").update(value).digest("hex").slice(0, 20)}`

export function databaseFingerprint(value: string | null) {
	if (!value) return null
	const url = new URL(value)
	const direct = url.hostname.match(/^db\.([a-z0-9-]+)\.supabase\.co$/i)
	const pooler = url.hostname.endsWith(".pooler.supabase.com")
		? decodeURIComponent(url.username).match(/\.([a-z0-9-]+)$/i)
		: null
	const project = direct?.[1] ?? pooler?.[1]
	return fingerprint(
		"pgres",
		project
			? `supabase:${project.toLowerCase()}:${url.pathname}`
			: `${url.hostname.toLowerCase()}:${url.port || "5432"}:${url.pathname}`
	)
}

export const GET: APIRoute = async ({ request }) => {
	const expected = process.env.FASTT_INFRA_HEALTH_TOKEN?.trim()
	const supplied = request.headers
		.get("authorization")
		?.match(/^Bearer\s+(.+)$/i)?.[1]
		?.trim()
	const headers = { "Cache-Control": "no-store", "Vary": "Authorization, Cookie" }
	if (
		!expected ||
		!supplied ||
		Buffer.byteLength(expected) !== Buffer.byteLength(supplied) ||
		!timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))
	) {
		try {
			await requireInternalPermission(request, "provider.compliance.read")
		} catch (error) {
			const status = error instanceof Response && error.status === 403 ? 403 : 401
			return Response.json(
				{ error: status === 403 ? "forbidden" : "unauthorized" },
				{ status, headers }
			)
		}
	}
	try {
		const db = readPostgresDatabaseEnv()
		const auth = process.env.SUPABASE_URL
		return Response.json(
			{
				database: databaseFingerprint(db.runtimeUrl),
				directDatabase: databaseFingerprint(db.directUrl),
				auth: auth ? fingerprint("auth", new URL(auth).origin.toLowerCase()) : null,
			},
			{ headers }
		)
	} catch {
		return Response.json({ error: "destination_configuration_invalid" }, { status: 503, headers })
	}
}
