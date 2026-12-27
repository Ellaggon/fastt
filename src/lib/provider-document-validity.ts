/** Convert an instant to the UTC representation of a date-only value. */
export function documentCivilDay(at: Date, timeZone: string) {
	const parts = new Intl.DateTimeFormat("en-US", {
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		timeZone,
	}).formatToParts(at)
	const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
	return new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day)))
}

/**
 * Documentary validity is expressed as a civil date, not an instant. A
 * document dated 26 September remains valid throughout that calendar day.
 */
export function isProviderDocumentExpired(expiresAt: Date | null | undefined, at = new Date()) {
	if (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) return false
	const startOfToday = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate())
	return expiresAt.getTime() < startOfToday
}

const bolivianTourExpiryKeys = new Set([
	"bo.tour.guide_credential",
	"bo.tour.operator_authorization",
])

type RenewalDocument = {
	status: string
	expiresAt?: Date | null
	definition?: { key?: string } | null
}

export function usesBolivianTourExpiry(key?: string) {
	return key !== undefined && bolivianTourExpiryKeys.has(key)
}

/** Operational reminder window, not a statutory validity period. */
export function documentRenewalNotice(
	document: RenewalDocument,
	at = new Date()
): { kind: "expired" | "due_soon"; daysRemaining: number } | null {
	if (document.status !== "verified") return null
	return declaredExpiryNotice(
		document.expiresAt,
		usesBolivianTourExpiry(document.definition?.key) ? documentCivilDay(at, "America/La_Paz") : at
	)
}

function declaredExpiryNotice(
	expiry: Date | null | undefined,
	at: Date
): ReturnType<typeof documentRenewalNotice> {
	if (!(expiry instanceof Date) || !Number.isFinite(expiry.getTime())) return null
	const day = (date: Date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
	const daysRemaining = Math.round((day(expiry) - day(at)) / 86_400_000)
	if (daysRemaining < 0) return { kind: "expired", daysRemaining }
	return daysRemaining <= 30 ? { kind: "due_soon", daysRemaining } : null
}

// Advisory for existing v1 evidence. Only the signed policy decides admission.
export function needsTourExpiryReview(
	document: { status: string; definitionVersionId?: string | null; expiresAt?: Date | null },
	definitions: readonly { id: string; key?: string }[]
) {
	return (
		document.status === "verified" &&
		!Number.isFinite(document.expiresAt?.getTime()) &&
		definitions.some(
			({ id, key }) => id === document.definitionVersionId && usesBolivianTourExpiry(key)
		)
	)
}

export function tourExpiryMessage(doc: RenewalDocument, at: Date) {
	if (!usesBolivianTourExpiry(doc.definition?.key)) return null
	if (doc.status !== "pending" && doc.status !== "verified") return null
	const notice = declaredExpiryNotice(doc.expiresAt, documentCivilDay(at, "America/La_Paz"))
	if (!notice) return null
	const prefix =
		doc.status === "pending" ? "Vencimiento declarado, pendiente de revisión" : "Vencimiento"
	const days = notice.daysRemaining
	const when =
		days < 0 ? "fecha vencida" : days === 0 ? "hoy" : days === 1 ? "mañana" : `en ${days} días`
	return `${prefix} · ${when}`
}
