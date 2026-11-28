import { createHash } from "node:crypto"
import { z } from "zod"
import { publishedAgreementTemplateSchema } from "./commercial-agreement-template"

/** Stable hash independent of JSONB object-key ordering. */
export function commercialSnapshotHash(value: unknown): string {
	const canonical = (entry: unknown): unknown => {
		if (Array.isArray(entry)) return entry.map(canonical)
		if (entry && typeof entry === "object")
			return Object.fromEntries(
				Object.entries(entry)
					.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
					.map(([key, item]) => [key, canonical(item)])
			)
		return entry
	}
	return createHash("sha256")
		.update(JSON.stringify(canonical(value)))
		.digest("hex")
}

export const standardAgreementSourceSchema = z.strictObject({
	templateId: z.string().min(1),
	template: publishedAgreementTemplateSchema,
	authorizationId: z.string().min(1),
	documentId: z.string().min(1),
	documentHash: z.string().length(64),
	signerUserId: z.string().min(1),
	identityHash: z.string().length(64),
})

/** Provenance lives in the existing immutable terms JSON; legacy schemas need no new agreement column. */
export function readStandardAgreementSource(
	row: { termsJson: unknown } | null | undefined
): unknown {
	const terms = row?.termsJson
	return terms && typeof terms === "object" && !Array.isArray(terms)
		? ((terms as Record<string, unknown>).standardSource ?? null)
		: null
}

export function standardAgreementGenerationAvailable(
	env: Record<string, string | undefined> = process.env
) {
	return (
		env.FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED === "true" &&
		env.FASTT_AGREEMENT_AUTOGENERATION_ENABLED === "true" &&
		["prepare", "enforce"].includes(env.FASTT_TOUR_AGREEMENT_MODE ?? "") &&
		Boolean(env.FASTT_TOUR_AGREEMENT_APPROVAL_REFERENCE?.trim())
	)
}
