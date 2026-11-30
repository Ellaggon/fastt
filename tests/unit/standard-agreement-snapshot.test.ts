import { describe, expect, it } from "vitest"
import {
	commercialSnapshotHash,
	standardAgreementGenerationAvailable,
} from "@/modules/financial/domain/standard-agreement-snapshot"

describe("standard agreement generation guards", () => {
	it("hashes nested JSON independently of JSONB key ordering", () => {
		expect(commercialSnapshotHash({ b: { z: 2, a: 1 }, a: [1, 2] })).toBe(
			commercialSnapshotHash({ a: [1, 2], b: { a: 1, z: 2 } })
		)
		expect(commercialSnapshotHash({ a: [1, 2] })).not.toBe(commercialSnapshotHash({ a: [2, 1] }))
	})
	it("requires explicit preparation approval, both gates and an active deployment", () => {
		const env = {
			FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED: "true",
			FASTT_AGREEMENT_AUTOGENERATION_ENABLED: "true",
			FASTT_TOUR_AGREEMENT_MODE: "prepare",
			FASTT_TOUR_AGREEMENT_APPROVAL_REFERENCE: "synthetic-test",
		}
		expect(standardAgreementGenerationAvailable(env)).toBe(true)
		for (const key of Object.keys(env))
			expect(standardAgreementGenerationAvailable({ ...env, [key]: "" })).toBe(false)
		expect(standardAgreementGenerationAvailable({ ...env, FASTT_TOUR_AGREEMENT_MODE: "off" })).toBe(
			false
		)
		expect(standardAgreementGenerationAvailable({})).toBe(false)
	})
})
