import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

describe("provider user lookup index", () => {
	it("indexes the user-first membership lookup in schema, baseline, and migration", () => {
		const schema = readFileSync(
			join(process.cwd(), "src/shared/infrastructure/db/schema/tables.ts"),
			"utf8"
		)
		const baseline = readFileSync(
			join(process.cwd(), "db/postgres/0001_initial_schema.sql"),
			"utf8"
		)
		const migration = readFileSync(
			join(process.cwd(), "db/migrations/2026-12-19_provider_user_user_id_lookup_idx.sql"),
			"utf8"
		)

		expect(schema).toContain('index("ProviderUser_userId_idx").on(table.userId)')
		expect(baseline).toContain('CREATE INDEX "ProviderUser_userId_idx" ON "ProviderUser" ("userId")')
		expect(migration).toMatch(/CREATE INDEX IF NOT EXISTS "ProviderUser_userId_idx"\s+ON "ProviderUser" \("userId"\)/)
	})
})
