import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { expect, it, vi } from "vitest"
import RecordCard from "@/components/booking/TourServiceRecord.astro"
const { read, enabled } = vi.hoisted(() => ({ read: vi.fn(), enabled: vi.fn() }))
vi.mock("@/lib/auth/getProviderIdFromRequest", () => ({
	getProviderIdFromRequest: async () => "provider",
}))
vi.mock("@/lib/tours/service-records", () => ({
	tourServiceRecord: read,
	tourRecordsEnabled: enabled,
}))
async function render(provider: boolean, state: string, active = true) {
	enabled.mockReturnValue(active)
	read.mockResolvedValue({ status: state })
	return (await AstroContainer.create()).renderToString(RecordCard, {
		props: { bookingId: "b", user: { id: "u" }, provider },
	})
}
it("keeps disabled and premature guest surfaces hidden", async () => {
	expect(await render(true, "unreported", false)).not.toContain("data-service-record=")
	expect(await render(false, "unreported")).not.toContain("data-service-record=")
})
it("keeps the provider declaration separate from a traveler response", async () => {
	const owner = await render(true, "unreported")
	expect(owner).toContain('data-statement="reported"')
	expect(owner).not.toContain('data-statement="confirmed"')
	const guest = await render(false, "reported")
	expect(guest).toContain('data-statement="confirmed"')
	expect(guest).toContain('data-statement="disputed"')
	expect(guest).not.toContain('data-statement="reported"')
})
it("keeps a dispute available after confirmation and removes actions on dispute", async () => {
	expect(await render(false, "confirmed")).toContain('data-statement="disputed"')
	const html = await render(false, "disputed")
	expect(html).toContain("fuera del cálculo")
	expect(html).not.toContain('data-statement="disputed"')
})
