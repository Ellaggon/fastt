import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { supportDate } from "../../src/lib/support-presentation"

describe("support triage surfaces", () => {
	it("preserves the internal support destination only for unauthenticated requests", () => {
		const admin = readFileSync("src/pages/admin/support/index.astro", "utf8")
		expect(admin).toMatch(
			/if \(principal\.status === 401\) \{\s*const params = new URLSearchParams\(\{ returnTo: Astro\.url\.pathname \+ Astro\.url\.search \}\)\s*return Astro\.redirect\(`\/SignInPage\?\$\{params\}`\)\s*\}\s*return principal/
		)
	})
	it("formats SQL history strings and typed dates consistently in Bolivia", () => {
		const timestamp = "2026-12-13T14:19:00.000Z"
		expect(supportDate(timestamp)).toBe(supportDate(new Date(timestamp)))
		expect(supportDate(timestamp)).toContain("10:19")
	})
	it("uses native POST navigation so a successful command never navigates to an API GET", () => {
		const component = readFileSync("src/components/support/SupportTriage.astro", "utf8")
		expect(component).toMatch(/<form\s+data-astro-reload\s+method="post"/)
		expect(component).toContain('name="revision"')
		expect(component).toContain('name="requestKey"')
		expect(component).toContain('name="returnStatus"')
		expect(component).toContain('name="returnPage"')
	})
	it("separates read-only provider presentation from scoped admin controls", () => {
		const provider = readFileSync("src/pages/provider/support/index.astro", "utf8")
		const admin = readFileSync("src/pages/admin/support/index.astro", "utf8")
		expect(provider).toContain("triageEnabled &&")
		expect(provider).not.toContain("canManage=")
		expect(admin).toContain("canManage={canReplyById.get(thread.id)}")
		expect(admin).toContain('aria-label="Cola de solicitudes"')
		expect(admin).toContain('id="support-detail"')
		expect(admin).toContain("Historial de gestión")
		expect(admin).toContain('"case.assign", { type: "provider", id: thread.providerId }')
		for (const source of [provider, admin]) expect(source).toContain("<SupportHours />")
	})
})
