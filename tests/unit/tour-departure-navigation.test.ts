import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import ts from "typescript"
import { expect, it, vi } from "vitest"

it("shows only additional charges, not the grand total, in both booking summaries", () => {
	const checkout = readFileSync("src/pages/checkout/tours.astro", "utf8")
	const expression = checkout.match(/const extras = (.+)/)?.[1]
	expect(expression).toBeTruthy()
	for (const [baseAmount, totalAmount, expected] of [
		[122, 122, 0],
		[122, 130, 8],
	]) {
		expect(
			runInNewContext(expression!, {
				quote: { baseAmount, totalAmount, taxesAndFees: { total: totalAmount } },
			})
		).toBe(expected)
	}
	const departure = readFileSync("src/components/tours/TourDepartureSection.astro", "utf8")
	expect(departure).toContain("Number(quote.totalAmount) - Number(quote.baseAmount)")
})

it("binds booking controls after client navigation, once per rendered page", () => {
	const source = readFileSync("src/components/tours/TourDepartureSection.astro", "utf8")
	const script = source.match(/<script>([\s\S]*?)<\/script>/)?.[1]
	expect(script).toBeTruthy()
	const search = { addEventListener: vi.fn() }
	const createRoot = () => ({
		dataset: { productId: "tour", ticketTypes: "[]" } as Record<string, string>,
		querySelectorAll: () => [],
		querySelector: () => null,
	})
	let root: ReturnType<typeof createRoot> | null = null
	let onPageLoad: (() => void) | undefined
	runInNewContext(ts.transpileModule(script!, {}).outputText, {
		document: {
			querySelector: (selector: string) => (selector === "[data-tour-booking-root]" ? root : null),
			getElementById: (id: string) => (id === "tourSearchBtn" ? search : null),
			addEventListener: (event: string, callback: () => void) => {
				if (event === "astro:page-load") onPageLoad = callback
			},
		},
	})
	expect(search.addEventListener).not.toHaveBeenCalled()
	root = createRoot()
	onPageLoad!()
	expect(search.addEventListener).toHaveBeenCalledTimes(1)
	onPageLoad!()
	expect(search.addEventListener).toHaveBeenCalledTimes(1)
	root = createRoot()
	onPageLoad!()
	expect(search.addEventListener).toHaveBeenCalledTimes(2)
})
