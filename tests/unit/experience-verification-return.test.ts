import { expect, it } from "vitest"
import { safeExperienceRequirementsReturn, safeVerificationReturn } from "@/lib/auth/returnTo"

it("keeps a business detour and its same-experience publication selection", () => {
	const preview = "/product/a/preview?variantId=option&ratePlanId=rate"
	const requirements = `/product/a/requirements?${new URLSearchParams({ returnTo: preview })}#experience-requirements`
	expect(safeExperienceRequirementsReturn(requirements)).toBe(requirements)
	expect(safeVerificationReturn(requirements)).toBe(requirements)
})
it.each([
	"https://evil.test/product/a/requirements",
	"//evil.test/product/a/requirements",
	"/product/a\\requirements",
	"/admin/providers/a",
	"/product/a/requirements/extra",
])("rejects an unrelated return %s", (value) => {
	expect(safeExperienceRequirementsReturn(value)).toBeNull()
})
it.each([
	"https://evil.test",
	"/product/b/preview?variantId=other",
	"/product/a/requirements?returnTo=loop",
])("discards an unsafe or cross-experience nested return %s", (value) => {
	const target = `/product/a/requirements?${new URLSearchParams({ returnTo: value, type: "insurance" })}`
	expect(safeExperienceRequirementsReturn(target)).toBe("/product/a/requirements?type=insurance")
})
