import { afterEach, expect, it, vi } from "vitest"
const { authorize } = vi.hoisted(() => ({ authorize: vi.fn() }))
vi.mock("@/lib/auth/internal-authorization", () => ({ requireInternalPermission: authorize }))
import {
	GET,
	databaseFingerprint,
} from "../../src/pages/api/internal/observability/destination-fingerprints"

afterEach(() => {
	vi.unstubAllEnvs()
	authorize.mockReset()
})

it("rejects missing token configuration even outside production", async () => {
	vi.stubEnv("FASTT_INFRA_HEALTH_TOKEN", "")
	authorize.mockRejectedValue(new Response(null, { status: 401 }))
	const response = await GET({ request: new Request("http://localhost/test") } as never)
	expect(response.status).toBe(401)
	expect(response.headers.get("cache-control")).toBe("no-store")
})

it("accepts an existing authorized administrative session", async () => {
	authorize.mockResolvedValue({ user: { id: "synthetic-admin" } })
	const request = new Request("http://localhost/test")
	const response = await GET({ request } as never)
	expect(response.status).toBe(200)
	expect(authorize).toHaveBeenCalledWith(request, "provider.compliance.read")
})

it("rejects a provider without internal permission", async () => {
	authorize.mockRejectedValue(new Response(null, { status: 403 }))
	const response = await GET({ request: new Request("http://localhost/test") } as never)
	expect(response.status).toBe(403)
})

it("normalizes direct and pooled database identities without credentials", () => {
	expect(databaseFingerprint("postgres://user:secret@db.example.supabase.co/postgres")).toBe(
		databaseFingerprint("postgres://postgres.example:other@aws.pooler.supabase.com:6543/postgres")
	)
})

it("returns only fingerprints for authorized requests", async () => {
	vi.stubEnv("FASTT_INFRA_HEALTH_TOKEN", "synthetic-token")
	vi.stubEnv("SUPABASE_URL", "https://example.supabase.co")
	const response = await GET({
		request: new Request("http://localhost/test", {
			headers: { authorization: "Bearer synthetic-token" },
		}),
	} as never)
	expect(response.status).toBe(200)
	const text = await response.text()
	expect(text).not.toContain("supabase.co")
	expect(text).not.toContain("synthetic-token")
	expect(Object.keys(JSON.parse(text))).toEqual(["database", "directDatabase", "auth"])
})
