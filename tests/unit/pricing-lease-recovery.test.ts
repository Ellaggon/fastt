import { beforeEach, describe, expect, it, vi } from "vitest"
import { PgDialect } from "drizzle-orm/pg-core"

const mocks = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock("@/shared/infrastructure/db/compat", async () => {
	const { sql } = await import("drizzle-orm")
	return { sql, db: { transaction: (callback: (tx: unknown) => unknown) => callback({ execute: mocks.execute }) } }
})

import { recoverExpiredPricingBulkJobLeases } from "@/lib/pricing/pricing-bulk-job-queue"

describe("expired pricing job attempt accounting", () => {
	beforeEach(() => mocks.execute.mockReset())
	for (const attempts of [0, 1]) {
		it(`persists attempt ${attempts + 1} and respects the two-attempt limit`, async () => {
			const exhausted = attempts + 1 >= 2
			mocks.execute
				.mockResolvedValueOnce([{ id: "synthetic-job", attempts, maxAttempts: 2, status: "running" }])
				.mockResolvedValueOnce([])
				.mockResolvedValueOnce([{ pending: exhausted ? 0 : 1, running: 0, succeeded: 0, failed: exhausted ? 1 : 0, skipped: 0, cancelled: 0 }])
				.mockResolvedValueOnce([])
			expect(await recoverExpiredPricingBulkJobLeases({ now: new Date("2030-01-01T00:00:00Z"), leaseMs: 300_000 })).toBe(1)
			const update = new PgDialect().sqlToQuery(mocks.execute.mock.calls[3][0])
			const attemptParameter = update.sql.match(/"attempts"\s*=\s*\$(\d+)/)
			expect(attemptParameter).not.toBeNull()
			expect(update.params[Number(attemptParameter![1]) - 1]).toBe(attempts + 1)
			expect(update.params[0]).toBe(exhausted ? "failed" : "queued")
			expect(update.sql).toContain('"lockedBy" = NULL')
		})
	}
})
