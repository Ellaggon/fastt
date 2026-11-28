import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock("@/lib/auth/internal-authorization", () => ({ requireInternalPermission: async () => ({ user: { id: "synthetic-admin" }, roles: [], grants: [] }), principalHasPermission: () => true }))
vi.mock("@/modules/financial/infrastructure/repositories/CommercialAgreementTemplateRepository", async (original) => ({ ...await original<Record<string, unknown>>(), listAgreementTemplates: mocks.list }))
import Templates from "@/pages/admin/commercial-agreement-templates.astro"
import Signers from "@/pages/admin/commercial-agreement-signers.astro"
import InternalAdminLayout from "@/layouts/InternalAdminLayout.astro"
beforeEach(() => { vi.stubEnv("FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED", "false"); mocks.list.mockResolvedValue({ items: [], page: 1, hasMore: false }) })
afterEach(() => vi.unstubAllEnvs())
it.each(["/admin/commercial-agreements", "/admin/commercial-agreement-templates", "/admin/commercial-agreement-signers"])("keeps the parent Agreements section active at %s", async (path) => {
	vi.stubEnv("FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED", "true")
	const container = await AstroContainer.create()
	const html = await container.renderToString(InternalAdminLayout, { request: new Request(`http://localhost${path}`) })
	const links = html.match(/<a\b[^>]*href="\/admin\/commercial-agreement-templates"[^>]*>/g) ?? []
	expect(links.length).toBeGreaterThan(0)
	for (const link of links) expect(link).toContain('aria-current="page"')
})
it("renders the template and signer navigation while the catalogue is disabled", async () => {
	const container = await AstroContainer.create()
	const templates = await container.renderToString(Templates, { request: new Request("http://localhost/admin/commercial-agreement-templates") })
	const signers = await container.renderToString(Signers, { request: new Request("http://localhost/admin/commercial-agreement-signers") })
	expect(templates).toContain("Catálogo no activado")
	expect(signers).toContain("Gestión no activada")
	expect(signers).toContain("Firmantes autorizados")
	expect(mocks.list).not.toHaveBeenCalled()
})
it("renders a blank draft editor without invented commission or currency", async () => {
	vi.stubEnv("FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED", "true")
	const container = await AstroContainer.create()
	const html = await container.renderToString(Templates, { request: new Request("http://localhost/admin/commercial-agreement-templates?new=1") })
	expect(html).toContain("Guardar borrador")
	expect(html).toContain('data-standard-form="template"')
	expect(html).toContain('name="terms.commissionPercent"')
	expect(html).not.toMatch(/name="terms.commissionPercent"[^>]*value="0"/)
	expect(html).not.toMatch(/name="terms.currency"[^>]*value="BOB"/)
	expect(html).not.toContain('data-standard-form="accept"')
})
