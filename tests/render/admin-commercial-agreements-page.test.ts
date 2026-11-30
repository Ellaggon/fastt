import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { expect, it, vi } from "vitest"
const mocks = vi.hoisted(() => ({ select: vi.fn() }))
vi.mock("@/shared/infrastructure/db/compat", async (original) => ({
 ...(await original<Record<string, unknown>>()), db: { select: mocks.select },
}))
import Page from "@/pages/admin/commercial-agreements.astro"
it("replaces the manual preparation page with the template catalogue", async () => {
 const container = await AstroContainer.create()
 const response = await container.renderToResponse(Page, {
  request: new Request("https://fastt.test/admin/commercial-agreements?providerId=synthetic-provider"),
 })
 expect(response.status).toBe(302)
 expect(response.headers.get("location")).toBe("/admin/commercial-agreement-templates")
 expect(mocks.select).not.toHaveBeenCalled()
 expect(await response.text()).not.toContain("Preparar propuesta")
})
