import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from "vitest"
import { db, eq, sql, User, AuditEvent } from "@/shared/infrastructure/db/compat"
import { withPostgresTransaction, closePostgresClients } from "@/shared/infrastructure/db/client"
import { CommercialAgreementTemplate } from "@/shared/infrastructure/db/schema/tables"
import {
	listAgreementTemplates,
	previewAgreementTemplateSelection,
	saveAgreementTemplateDraft,
} from "@/modules/financial/infrastructure/repositories/CommercialAgreementTemplateRepository"

const actor = `template-test-${crypto.randomUUID()}`
const draft = () => ({
	key: `synthetic-${crypto.randomUUID()}`,
	version: 1,
	label: "Synthetic template only",
	status: "draft",
	scope: {
		line: "tour",
		contractCountry: "BO",
		collectionModel: "property_collect",
		holderTypes: ["persona_natural", "entidad"],
		language: "es",
	},
	terms: {},
})
async function rollback(work: () => Promise<void>) {
	const marker = new Error("rollback-synthetic-template-test")
	try {
		await withPostgresTransaction(async () => {
			await db.insert(User).values({
				id: actor,
				email: `${actor}@fastt.test`,
				username: actor,
				registrationDate: new Date(),
			})
			await work()
			throw marker
		})
	} catch (error) {
		if (error !== marker) throw error
	}
}
describe.skipIf(!process.env.FASTT_TEST_DATABASE_URL)(
	"commercial template persisted catalogue",
	() => {
		beforeAll(() => {
			vi.stubEnv("FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED", "true")
		})
		afterEach(() => vi.stubEnv("FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED", "true"))
		afterAll(async () => {
			vi.unstubAllEnvs()
			await closePostgresClients()
		})
		it("persists an empty economic draft and audit in the same transaction", () =>
			rollback(async () => {
				const saved = await saveAgreementTemplateDraft(
					{ draft: draft(), expectedRevision: 0 },
					actor
				)
				expect(saved.revision).toBe(1)
				expect(saved.payloadJson).toMatchObject({ terms: {}, status: "draft" })
				const events = await db.select().from(AuditEvent).where(eq(AuditEvent.entityId, saved.id))
				expect(events).toHaveLength(1)
				expect(events[0].actorUserId).toBe(actor)
			}))
		it("rejects stale revisions, duplicate creation and nonsequential versions", () =>
			rollback(async () => {
				const input = draft()
				await saveAgreementTemplateDraft({ draft: input, expectedRevision: 0 }, actor)
				const changed = { ...input, label: "Edited synthetic template" }
				expect(
					(await saveAgreementTemplateDraft({ draft: changed, expectedRevision: 1 }, actor))
						.revision
				).toBe(2)
				await expect(
					saveAgreementTemplateDraft({ draft: input, expectedRevision: 1 }, actor)
				).rejects.toThrow("template_revision_conflict")
				await expect(
					saveAgreementTemplateDraft({ draft: input, expectedRevision: 0 }, actor)
				).rejects.toThrow("template_revision_conflict")
				await expect(
					saveAgreementTemplateDraft(
						{ draft: { ...input, version: 3 }, expectedRevision: 0 },
						actor
					)
				).rejects.toThrow("template_version_conflict")
				expect(
					(
						await saveAgreementTemplateDraft(
							{ draft: { ...input, version: 2 }, expectedRevision: 0 },
							actor
						)
					).version
				).toBe(2)
			}))
		it("does not select a draft or enable an agreement", () =>
			rollback(async () => {
				await saveAgreementTemplateDraft({ draft: draft(), expectedRevision: 0 }, actor)
				expect(
					await previewAgreementTemplateSelection({
						line: "tour",
						contractCountry: "BO",
						collectionModel: "property_collect",
						holderType: "entidad",
						language: "es",
						onDate: "2026-11-25",
					})
				).toEqual({ status: "not_configured" })
			}))
		it("rolls back the draft if the audit write fails", () =>
			rollback(async () => {
				await db.execute(
					sql`ALTER TABLE "AuditEvent" ADD CONSTRAINT "synthetic_template_audit_failure" CHECK (action <> 'commercial_template.draft_created') NOT VALID`
				)
				const input = draft()
				await expect(
					saveAgreementTemplateDraft({ draft: input, expectedRevision: 0 }, actor)
				).rejects.toThrow()
				expect(
					await db
						.select()
						.from(CommercialAgreementTemplate)
						.where(eq(CommercialAgreementTemplate.key, input.key))
				).toHaveLength(0)
			}))
		it("protects published content and retains retired history", () =>
			rollback(async () => {
				const input = draft()
				const saved = await saveAgreementTemplateDraft({ draft: input, expectedRevision: 0 }, actor)
				// This synthetic SQL transition tests storage, not an administrative publication command.
				const published = {
					...input,
					status: "published",
					terms: {
						commissionPercent: 12,
						commissionBase: "Synthetic commission base for testing only.",
						currency: "BOB",
						effectiveFrom: "2026-01-01",
						effectiveTo: "2026-12-31",
						paymentTiming: "Synthetic payment timing only.",
						cancellationTerms: "Synthetic cancellation conditions only.",
						settlementTerms: "Synthetic settlement conditions only.",
						fiscalResponsibilities: "Synthetic fiscal responsibilities only.",
						fullTerms:
							"Synthetic terms for an isolated persistence test only. Not an offer, approval of economic conditions, supplier consent or a real agreement.",
						documentReference: "synthetic-test-only",
					},
					publication: {
						approvedBy: actor,
						approvalReference: "synthetic-test-only",
						approvedAt: "2026-01-01T00:00:00Z",
						publishedAt: "2026-01-01T01:00:00Z",
					},
				}
				await db
					.update(CommercialAgreementTemplate)
					.set({ status: "published", revision: 2, payloadJson: published })
					.where(eq(CommercialAgreementTemplate.id, saved.id))
				const context = {
					line: "tour",
					contractCountry: "BO",
					collectionModel: "property_collect",
					holderType: "entidad",
					language: "es",
					onDate: "2026-11-25",
				}
				expect((await previewAgreementTemplateSelection(context)).status).toBe("selected")
				await expect(
					db.transaction((tx) =>
						tx
							.update(CommercialAgreementTemplate)
							.set({ revision: 3, payloadJson: { ...published, label: "Tampered" } })
							.where(eq(CommercialAgreementTemplate.id, saved.id))
					)
				).rejects.toThrow("commercial_template_immutable")
				await expect(
					saveAgreementTemplateDraft({ draft: input, expectedRevision: 2 }, actor)
				).rejects.toThrow("template_revision_conflict")
				await db
					.update(CommercialAgreementTemplate)
					.set({ status: "retired", revision: 3, payloadJson: { ...published, status: "retired" } })
					.where(eq(CommercialAgreementTemplate.id, saved.id))
				expect((await previewAgreementTemplateSelection(context)).status).toBe("not_configured")
				await expect(
					db.transaction((tx) =>
						tx
							.delete(CommercialAgreementTemplate)
							.where(eq(CommercialAgreementTemplate.id, saved.id))
					)
				).rejects.toThrow("commercial_template_history_required")
			}))
		it("accepts only one of two concurrent edits", async () => {
			// Committed synthetic history remains in the isolated test database until it is discarded.
			const user = `${actor}-concurrent`
			await db
				.insert(User)
				.values({
					id: user,
					email: `${user}@fastt.test`,
					username: user,
					registrationDate: new Date(),
				})
			const input = draft()
			await saveAgreementTemplateDraft({ draft: input, expectedRevision: 0 }, user)
			const results = await Promise.allSettled(
				["First edit", "Second edit"].map((label) =>
					saveAgreementTemplateDraft({ draft: { ...input, label }, expectedRevision: 1 }, user)
				)
			)
			expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
			expect(results.filter((result) => result.status === "rejected")).toHaveLength(1)
			const rows = await db
				.select()
				.from(CommercialAgreementTemplate)
				.where(eq(CommercialAgreementTemplate.key, input.key))
			expect(rows).toHaveLength(1)
			expect(rows[0].revision).toBe(2)
		})
		it("does not read or write when the catalogue is disabled", async () => {
			vi.stubEnv("FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED", "false")
			await expect(listAgreementTemplates()).rejects.toThrow("template_catalogue_disabled")
			await expect(
				saveAgreementTemplateDraft({ draft: draft(), expectedRevision: 0 }, actor)
			).rejects.toThrow("template_catalogue_disabled")
		})
	}
)
