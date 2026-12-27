import { readFileSync } from "node:fs"
import { expect, test, type Page } from "@playwright/test"
import ts from "typescript"

const component = readFileSync(
	new URL("../../src/components/ui/Select.astro", import.meta.url),
	"utf8"
)
const source = component.match(/<script>([\s\S]*?)<\/script>/)?.[1]
if (!source) throw new Error("Select component script missing")
const script = ts.transpileModule(source, {
	compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText

function selector(id: string) {
	return `<div id="${id}" data-fastt-select>
		<select><option value="one">One</option><option value="two">Two</option><option value="three">Three</option></select>
		<button type="button" data-fastt-select-trigger aria-expanded="false"><span data-fastt-select-label></span></button>
		<ul class="menu hidden" data-fastt-select-menu role="listbox"></ul>
	</div>`
}

async function loadSelects(page: Page) {
	await page.setContent(`<style>
		body { margin: 16px; }
		.hidden { display: none; }
		[data-fastt-select] { position: relative; width: 240px; margin: 24px 0; }
		[data-fastt-select] select { position: absolute; width: 1px; height: 1px; overflow: hidden; }
		[data-fastt-select-trigger] { width: 100%; height: 40px; }
		.menu { overflow-y: auto; padding: 5px; margin: 0; background: white; border: 1px solid gray; list-style: none; }
		.fastt-select__option { display: block; width: 100%; height: 36px; }
		.spacer { height: 1500px; }
	</style>${selector("first")}${selector("second")}<button id="outside">Outside</button><div class="spacer"></div>`)
	await page.addScriptTag({ content: script })
}

test("closing or switching selects unmounts the portaled menu and clears its open state", async ({
	page,
}) => {
	await loadSelects(page)
	const first = page.locator("#first [data-fastt-select-trigger]")
	const second = page.locator("#second [data-fastt-select-trigger]")
	const portals = page.locator("body > [data-fastt-select-menu]")
	await first.click()
	await expect(portals).toHaveCount(1)
	await second.click()
	await expect(first).toHaveAttribute("aria-expanded", "false")
	await expect(portals).toHaveCount(1)
	await expect(second).toHaveAttribute("aria-expanded", "true")
	await portals.getByRole("option", { name: "Two" }).click()
	await expect(page.locator("#second select")).toHaveValue("two")
	await expect(portals).toHaveCount(0)
	await first.click()
	await page.locator("#outside").click()
	await expect(portals).toHaveCount(0)
	await first.click()
	await page.keyboard.press("Escape")
	await expect(portals).toHaveCount(0)
	await expect(first).toBeFocused()
})

test("scrolling the trigger out of view closes the portal without leaving a floating menu", async ({
	page,
}) => {
	await loadSelects(page)
	const first = page.locator("#first [data-fastt-select-trigger]")
	await first.click()
	await expect(page.locator("body > [data-fastt-select-menu]")).toHaveCount(1)
	await page.evaluate(() => window.scrollTo(0, 1000))
	await expect(page.locator("body > [data-fastt-select-menu]")).toHaveCount(0)
	await expect(first).toHaveAttribute("aria-expanded", "false")
})

test("a menu near the viewport edge remains visible and supports keyboard selection", async ({
	page,
}) => {
	await page.setViewportSize({ width: 600, height: 220 })
	await loadSelects(page)
	const second = page.locator("#second [data-fastt-select-trigger]")
	await second.focus()
	await second.press("ArrowDown")
	const portal = page.locator("body > [data-fastt-select-menu]")
	await expect(portal).toBeVisible()
	const bounds = await portal.boundingBox()
	expect(bounds).not.toBeNull()
	expect(bounds!.y).toBeGreaterThanOrEqual(0)
	expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(220)
	await page.keyboard.press("Enter")
	await expect(page.locator("#second select")).toHaveValue("two")
	await expect(portal).toHaveCount(0)
})
