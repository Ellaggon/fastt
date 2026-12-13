export const supportHoursLabel = "Lunes a viernes, de 08:00 a 18:00, hora de Bolivia"

export function isSupportOpen(at: Date = new Date()): boolean {
	if (!Number.isFinite(at.getTime())) return false
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: "America/La_Paz",
		weekday: "short",
		hour: "2-digit",
		hourCycle: "h23",
	}).formatToParts(at)
	const weekday = parts.find((part) => part.type === "weekday")?.value
	const hour = Number(parts.find((part) => part.type === "hour")?.value)
	return ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(weekday ?? "") && hour >= 8 && hour < 18
}
