import type { APIContext } from "astro"
import { expect, it, vi } from "vitest"

import { POST as associate } from "@/pages/api/internal/financial/evidence/associate"
import { POST as review } from "@/pages/api/internal/financial/reconciliation-matches/review"
import { POST as reference } from "@/pages/api/internal/financial/references"

vi.mock("@/lib/auth/getUserFromRequest", () => ({
	getUserFromRequest: async () => ({ id: "staff", email: "staff@example.com" }),
}))
vi.mock("@/lib/auth/getProviderIdFromRequest", () => ({
	getProviderIdFromRequest: async () => "provider",
}))
vi.mock("@/lib/auth/providerSessionSurface", () => ({
	getProviderSessionSurfaceFromRequest: async () => ({
		providerId: "provider",
		permissions: { canManagePayments: false },
	}),
}))
vi.mock("@/lib/dev/ensureLocalFinancialDemoSeed", () => ({
	ensureLocalFinancialDemoSeed: async () => {},
}))
vi.mock("@/shared/infrastructure/db/compat", () => ({ db: {} }))
vi.mock("@/lib/financial/financialApiProductScope", () => ({}))
vi.mock("@/container/financial.container", () => ({}))
vi.mock("@/modules/financial/public", () => ({}))
vi.mock("@/lib/cache/invalidation", () => ({}))

it.each([
	["references", reference],
	["evidence/associate", associate],
	["reconciliation-matches/review", review],
] as const)("rejects staff writes to %s before reading input", async (path, handler) => {
	const request = new Request(`http://localhost/api/internal/financial/${path}`, {
		method: "POST",
		body: "{}",
	})
	const response = await handler({ request } as APIContext)
	expect(response.status).toBe(403)
	expect(request.bodyUsed).toBe(false)
})
