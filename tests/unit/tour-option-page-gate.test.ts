import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { MiddlewareHandler } from "astro"
const mocks = vi.hoisted(() => ({ auth: vi.fn(), session: vi.fn() }))
vi.mock("@/lib/auth/requireProvider", () => ({ requireProvider: mocks.auth }))
vi.mock("@/lib/onboarding/tourOptionSession", () => ({ getOptionSession: mocks.session }))
vi.mock("@/lib/auth/ensureAuthSession", () => ({ ensureAuthSessionForRequest: async () => [] }))
vi.mock("@/lib/dashboard/workspaceRequestContext", () => ({ buildWorkspaceRequestContext: vi.fn() }))
import { onRequest } from "@/middleware"
function context(
	query = "?playbook=add-tour-option&productId=tour-a&sessionId=session-a&variantId=option-a&ratePlanId=rate-a"
) {
	const url = new URL(`/rates/calendar${query}`, "http://localhost")
	return {
		url,
		request: new Request(url),
		locals: {},
		redirect: (location: string) => new Response(null, { status: 302, headers: { Location: location } }),
	} as unknown as Parameters<MiddlewareHandler>[0]
}
async function invoke(ctx: Parameters<MiddlewareHandler>[0], next: Parameters<MiddlewareHandler>[1]) {
	const response = await onRequest(ctx, next)
	expect(response).toBeInstanceOf(Response)
	return response as Response
}
beforeEach(() => {
	vi.clearAllMocks()
	mocks.auth.mockResolvedValue({ providerId: "provider-a", user: { id: "user-a" } })
	mocks.session.mockResolvedValue({
		id: "session-a",
		productId: "tour-a",
		variantId: "option-a",
		ratePlanId: "rate-a",
		status: "active",
	})
})
afterEach(() => vi.unstubAllEnvs())
it("validates and shares the session before any rendering begins", async () => {
	const ctx = context()
	const next = vi.fn(async () => {
		expect(ctx.locals.optionPreparationSession?.id).toBe("session-a")
		return new Response("rendered")
	})
	expect((await invoke(ctx, next)).status).toBe(200)
	expect(next).toHaveBeenCalledOnce()
})
it("redirects a closed session before rendering, avoiding ResponseSentError", async () => {
	mocks.session.mockResolvedValue({ productId: "tour-a", status: "completed" })
	const next = vi.fn(async () => new Response("rendered"))
	const response = await invoke(context(), next)
	expect(response.headers.get("Location")).toBe("/product/tour-a/departures")
	expect(next).not.toHaveBeenCalled()
})
it("rejects another offer before rendering", async () => {
	mocks.session.mockResolvedValue({ productId: "tour-a", status: "active", variantId: "option-b" })
	const next = vi.fn(async () => new Response("rendered"))
	expect((await invoke(context(), next)).status).toBe(409)
	expect(next).not.toHaveBeenCalled()
})
it("preserves authentication return and leaves ordinary pages unaffected", async () => {
	mocks.auth.mockImplementation(async (_request, opts) => {
		throw opts.unauthorizedResponse
	})
	const next = vi.fn(async () => new Response("rendered"))
	const response = await invoke(context(), next)
	expect(response.headers.get("Location")).toContain("/SignInPage?returnTo=")
	expect(next).not.toHaveBeenCalled()
	mocks.auth.mockClear()
	expect((await invoke(context(""), next)).status).toBe(200)
	expect(mocks.auth).not.toHaveBeenCalled()
})
it("finishes private Netlify workspace HTML before handing it to the adapter", async () => {
	vi.stubEnv("FASTT_DATA_ENV", "staging")
	vi.stubEnv("FASTT_HOSTING_EVALUATION_READ_ONLY", "true")
	vi.stubEnv("FASTT_HOSTING_EVALUATION_PASSWORD", "x".repeat(32))
	const url = new URL("https://branch--fastt-netlify-evaluation.netlify.app/catalog/tours")
	const source = context("")
	const ctx = {
		...source,
		url,
		request: new Request(url, {
			headers: { authorization: `Basic ${Buffer.from(`fastt-evaluation:${"x".repeat(32)}`).toString("base64")}` },
		}),
	}
	let finished = false
	const stream = new ReadableStream({
		async pull(controller) {
			await Promise.resolve()
			controller.enqueue(new TextEncoder().encode("<html>catalog</html>"))
			finished = true
			controller.close()
		},
	}, { highWaterMark: 0 })
	const response = await invoke(ctx, async () => new Response(stream, {
		headers: { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": "session=fixture; HttpOnly" },
	}))
	expect(finished).toBe(true)
	expect(await response.text()).toBe("<html>catalog</html>")
	expect(response.headers.get("Set-Cookie")).toContain("session=fixture")
	expect(response.headers.get("Cache-Control")).toBe("private, no-store")
})
