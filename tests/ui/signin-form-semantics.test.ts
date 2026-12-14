import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const page = readFileSync(
	new URL("../../src/pages/SignInPage/index.astro", import.meta.url),
	"utf8"
)
const formFor = (action: string) => {
	const form = page.match(new RegExp(`<form\\b[^>]*action="${action}"[^>]*>[\\s\\S]*?</form>`))
	expect(form).not.toBeNull()
	return form![0]
}

describe("authentication form semantics", () => {
	it.each(["signin", "signup", "recover-password"])("uses a native POST for %s", (action) => {
		const form = formFor(`/api/auth/${action}`)
		expect(form).toContain('method="post"')
		expect(form).toContain("data-astro-reload")
		expect(form).toContain('type="submit"')
	})

	it("distinguishes existing credentials from account creation for password managers", () => {
		const signin = formFor("/api/auth/signin")
		expect(signin).toContain('autocomplete="username"')
		expect(signin).toContain('autocomplete="current-password"')
		expect(signin).toContain('enterkeyhint="go"')
		const signup = formFor("/api/auth/signup")
		expect(signup).toContain('autocomplete="username"')
		expect(signup).toContain('autocomplete="new-password"')
	})
})
