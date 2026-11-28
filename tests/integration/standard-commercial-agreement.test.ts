import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import {
	db,
	eq,
	sql,
	User,
	Provider,
	ProviderHolderProfile,
	ProviderUser,
	ProviderCommercialLine,
	ProviderTaxConfiguration,
	ProviderVerification,
	ProviderDocument,
	DocumentDefinition,
	DocumentDefinitionVersion,
	ProviderAuditLog,
} from "@/shared/infrastructure/db/compat"
import { withPostgresTransaction, closePostgresClients } from "@/shared/infrastructure/db/client"
import {
	CommercialAgreementTemplate,
	CommercialAgreementSignerAuthorization,
	ProviderCommercialAgreement,
	CommercialAgreementTemplateApproval,
} from "@/shared/infrastructure/db/schema/tables"
import {
	recordSigningAuthorization,
	revokeSigningAuthorization,
} from "@/modules/financial/infrastructure/repositories/CommercialAgreementSignerRepository"
import {
	prepareStandardCommercialAgreement,
	presentStandardCommercialAgreement,
} from "@/modules/financial/infrastructure/repositories/StandardCommercialAgreementRepository"
import { saveAgreementTemplateDraft } from "@/modules/financial/infrastructure/repositories/CommercialAgreementTemplateRepository"
import {
	offerCommercialAgreement,
	acceptCommercialAgreement,
} from "@/modules/financial/commercial-agreements"
import { governAgreementTemplate } from "@/modules/financial/infrastructure/repositories/CommercialAgreementTemplateGovernanceRepository"
import { readStandardAgreementSource } from "@/modules/financial/domain/standard-agreement-snapshot"

function enable() {
	vi.stubEnv("FASTT_AGREEMENT_TEMPLATE_CATALOG_ENABLED", "true")
	vi.stubEnv("FASTT_AGREEMENT_AUTOGENERATION_ENABLED", "true")
	vi.stubEnv("FASTT_TOUR_AGREEMENT_MODE", "prepare")
	vi.stubEnv("FASTT_TOUR_AGREEMENT_APPROVAL_REFERENCE", "isolated-standard-test")
	vi.stubEnv("FASTT_TOUR_AGREEMENT_PROVIDER_IDS", "")
}
const terms = {
	commissionPercent: 12,
	commissionBase: "Synthetic commission base for tests only.",
	currency: "BOB",
	effectiveFrom: "2020-01-01",
	effectiveTo: "2099-12-31",
	paymentTiming: "Synthetic payment timing only.",
	cancellationTerms: "Synthetic cancellation conditions only.",
	settlementTerms: "Synthetic settlement conditions only.",
	fiscalResponsibilities: "Synthetic fiscal responsibilities only.",
	fullTerms:
		"Synthetic terms for isolated testing only. Not an offer, approval of economic conditions, supplier consent or a real agreement between parties.",
	documentReference: "synthetic-standard-only",
}
async function fixture(holderType = "entidad") {
	const suffix = crypto.randomUUID()
	const providerId = `standard-provider-${suffix}`,
		signer = `signer-${suffix}`,
		reviewer = `reviewer-${suffix}`
	await db.insert(User).values(
		[signer, reviewer].map((id) => ({
			id,
			email: `${id}@fastt.test`,
			username: id,
			registrationDate: new Date(),
		}))
	)
	await db.insert(Provider).values({
		id: providerId,
		legalName: "Synthetic seller",
		dataClassification: "fixture",
		accountPurpose: "integration_certification",
	})
	await db
		.insert(ProviderUser)
		.values({ id: crypto.randomUUID(), providerId, userId: signer, role: "owner" })
	await db.insert(ProviderHolderProfile).values({
		providerId,
		holderType,
		holderCountry: "BO",
		taxResidenceCountry: "BO",
		declarationStatus: "verified",
	})
	await db.insert(ProviderCommercialLine).values({
		id: crypto.randomUUID(),
		providerId,
		line: "tour",
		source: "onboarding",
		collectionModel: "property_collect",
	})
	await db
		.insert(ProviderTaxConfiguration)
		.values({ providerId, status: "verified", businessRegistrationNumber: "synthetic-tax" })
	await db.insert(ProviderVerification).values({
		id: crypto.randomUUID(),
		providerId,
		status: "approved",
		reviewedBy: reviewer,
		reviewedAt: new Date(),
	})
	const key =
		holderType === "entidad" ? "bo.holder.entity_representation" : "bo.holder.personal_identity"
	let [definition] = await db
		.select()
		.from(DocumentDefinition)
		.where(eq(DocumentDefinition.key, key))
	if (!definition)
		[definition] = await db
			.insert(DocumentDefinition)
			.values({ id: crypto.randomUUID(), key })
			.returning()
	const [existing] = await db
		.select()
		.from(DocumentDefinitionVersion)
		.where(eq(DocumentDefinitionVersion.definitionId, definition.id))
	const [version] = existing
		? [existing]
		: await db
				.insert(DocumentDefinitionVersion)
				.values({
					id: crypto.randomUUID(),
					definitionId: definition.id,
					version: 1,
					status: "published",
					label: "Synthetic signing evidence",
					description: "Synthetic only",
					family: "identity",
					captureJson: {},
				})
				.returning()
	const [document] = await db
		.insert(ProviderDocument)
		.values({
			id: crypto.randomUUID(),
			providerId,
			type: holderType === "entidad" ? "business_registration" : "government_id",
			definitionVersionId: version.id,
			status: "verified",
			fileUrl: "https://synthetic.invalid/test-only.pdf",
			reviewedAt: new Date(),
			reviewedBy: reviewer,
			subjectType: holderType === "entidad" ? "legal_entity" : "person",
			subjectReference: providerId,
			expiresAt: new Date("2098-01-01T00:00:00Z"),
		})
		.returning()
	const review = {
		providerId,
		signerUserId: signer,
		documentId: document.id,
		reviewReference: "synthetic-authority-review",
		validUntil: "2090-01-01T00:00:00Z",
		confirmedAuthority: true,
	}
	const authorization = await recordSigningAuthorization(review, reviewer)
	const draft = {
		key: `standard-${suffix}`,
		version: 1,
		label: "Synthetic standard template",
		status: "draft",
		scope: {
			line: "tour",
			contractCountry: "BO",
			collectionModel: "property_collect",
			holderTypes: ["persona_natural", "entidad"],
			language: "es",
		},
		terms,
	}
	const template = await saveAgreementTemplateDraft({ draft, expectedRevision: 0 }, reviewer)
	const published = {
		...draft,
		status: "published",
		publication: {
			approvedBy: reviewer,
			approvalReference: "synthetic-template-approval",
			approvedAt: "2020-01-01T00:00:00Z",
			publishedAt: "2020-01-01T01:00:00Z",
		},
	}
	await db
		.update(CommercialAgreementTemplate)
		.set({ status: "published", revision: 2, payloadJson: published })
		.where(eq(CommercialAgreementTemplate.id, template.id))
	return {
		providerId,
		signer,
		reviewer,
		document,
		authorization,
		review,
		template,
		published,
		request: {
			providerId,
			actorUserId: signer,
			signerUserId: signer,
			authorizationId: authorization.id,
		},
	}
}
async function rollback(work: () => Promise<void>) {
	const marker = new Error("rollback-standard-agreement-test")
	try {
		await withPostgresTransaction(async () => {
			await work()
			throw marker
		})
	} catch (error) {
		if (error !== marker) throw error
	}
}
describe.skipIf(!process.env.FASTT_TEST_DATABASE_URL)(
	"standard commercial agreement generation",
	() => {
		beforeAll(enable)
		afterEach(() => {
			vi.useRealTimers()
			enable()
		})
		afterAll(async () => {
			vi.unstubAllEnvs()
			await closePostgresClients()
		})
		it.each(["entidad", "persona_natural"])(
			"prepares an immutable snapshot for %s without offering or accepting",
			(type) =>
				rollback(async () => {
					const f = await fixture(type)
					const result = await prepareStandardCommercialAgreement(f.request)
					expect(result.reused).toBe(false)
					expect(result.agreement).toMatchObject({
						status: "requested",
						offeredAt: null,
						offeredByUserId: null,
						acceptedAt: null,
						acceptedByUserId: null,
						caseId: null,
						authorizedSignerUserId: f.signer,
					})
					expect(result.agreement.termsJson).toMatchObject({
						...terms,
						beneficiaryProviderId: f.providerId,
					})
					expect(readStandardAgreementSource(result.agreement)).toMatchObject({
						template: f.published,
						authorizationId: f.authorization.id,
						documentId: f.document.id,
					})
					await expect(
						db.transaction((tx) =>
							tx
								.update(ProviderCommercialAgreement)
								.set({ termsHash: "changed" })
								.where(eq(ProviderCommercialAgreement.id, result.agreement.id))
						)
					).rejects.toThrow("standard_agreement_snapshot_immutable")
					vi.stubEnv("FASTT_TOUR_AGREEMENT_PROVIDER_IDS", f.providerId)
					await expect(
						offerCommercialAgreement({
							providerId: f.providerId,
							agreementId: result.agreement.id,
							actorUserId: f.reviewer,
							terms,
							signerUserId: f.signer,
							representationReference: f.authorization.id,
						})
					).rejects.toThrow("standard_offer_requires_autoservice")
				})
		)
		it("reuses the prepared proposal and authority without duplicate audit entries", () =>
			rollback(async () => {
				const f = await fixture()
				expect((await recordSigningAuthorization(f.review, f.reviewer)).id).toBe(f.authorization.id)
				const first = await prepareStandardCommercialAgreement(f.request)
				const second = await prepareStandardCommercialAgreement(f.request)
				expect(second.reused).toBe(true)
				expect(second.agreement.id).toBe(first.agreement.id)
				expect(
					await db
						.select()
						.from(ProviderAuditLog)
						.where(eq(ProviderAuditLog.entityId, first.agreement.id))
				).toHaveLength(1)
			}))
		it("does not mistake membership, self-review or foreign evidence for signing authority", () =>
			rollback(async () => {
				const f = await fixture()
				await expect(recordSigningAuthorization(f.review, f.signer)).rejects.toThrow(
					"independent_signer_review_required"
				)
				await expect(
					prepareStandardCommercialAgreement({ ...f.request, authorizationId: "unknown" })
				).rejects.toThrow("signer_authorization_required")
				await expect(
					recordSigningAuthorization({ ...f.review, documentId: "foreign-document" }, f.reviewer)
				).rejects.toThrow("verified_signing_evidence_required")
				await expect(
					prepareStandardCommercialAgreement({ ...f.request, actorUserId: f.reviewer })
				).rejects.toThrow("requester_not_member")
			}))
		it("rejects revoked or expired authority", () =>
			rollback(async () => {
				const f = await fixture()
				vi.useFakeTimers({ toFake: ["Date"] })
				vi.setSystemTime(new Date("2091-01-01T00:00:00Z"))
				await expect(prepareStandardCommercialAgreement(f.request)).rejects.toThrow(
					"signer_authorization_required"
				)
				vi.useRealTimers()
				const revocation = {
					providerId: f.providerId,
					authorizationId: f.authorization.id,
					reason: "Synthetic authority withdrawn",
				}
				await revokeSigningAuthorization(revocation, f.reviewer)
				expect((await revokeSigningAuthorization(revocation, f.reviewer)).id).toBe(
					f.authorization.id
				)
				await expect(
					db.transaction((tx) =>
						tx
							.delete(CommercialAgreementSignerAuthorization)
							.where(eq(CommercialAgreementSignerAuthorization.id, f.authorization.id))
					)
				).rejects.toThrow("signer_authorization_history_required")
				await expect(prepareStandardCommercialAgreement(f.request)).rejects.toThrow(
					"signer_authorization_required"
				)
			}))
		it("rechecks evidence changes and document rejection", () =>
			rollback(async () => {
				const f = await fixture()
				await db
					.update(ProviderDocument)
					.set({ metadataJson: { syntheticReviewRevision: 2 } })
					.where(eq(ProviderDocument.id, f.document.id))
				await expect(prepareStandardCommercialAgreement(f.request)).rejects.toThrow(
					"signer_evidence_changed"
				)
				await db
					.update(ProviderDocument)
					.set({ status: "rejected" })
					.where(eq(ProviderDocument.id, f.document.id))
				await expect(prepareStandardCommercialAgreement(f.request)).rejects.toThrow(
					"verified_signing_evidence_required"
				)
			}))
		it("rejects missing coverage or ambiguous templates", () =>
			rollback(async () => {
				const f = await fixture()
				await db.insert(CommercialAgreementTemplate).values({
					id: crypto.randomUUID(),
					key: `${f.template.key}-conflict`,
					version: 1,
					revision: 1,
					status: "published",
					payloadJson: { ...f.published, key: `${f.template.key}-conflict` },
					createdByUserId: f.reviewer,
					updatedByUserId: f.reviewer,
				})
				await expect(prepareStandardCommercialAgreement(f.request)).rejects.toThrow(
					"template_conflict"
				)
				await db
					.update(ProviderHolderProfile)
					.set({ holderCountry: "PE", taxResidenceCountry: "PE" })
					.where(eq(ProviderHolderProfile.providerId, f.providerId))
				await expect(prepareStandardCommercialAgreement(f.request)).rejects.toThrow(
					"verified_signing_evidence_required"
				)
			}))
		it("requires review for unsupported cross-border tax residence", () =>
			rollback(async () => {
				const f = await fixture()
				await db
					.update(ProviderHolderProfile)
					.set({ taxResidenceCountry: "PE" })
					.where(eq(ProviderHolderProfile.providerId, f.providerId))
				await expect(prepareStandardCommercialAgreement(f.request)).rejects.toThrow(
					"cross_border_contract_requires_review"
				)
			}))
		it("keeps identity, tax and collection checks independent", () =>
			rollback(async () => {
				const f = await fixture()
				await db
					.update(ProviderTaxConfiguration)
					.set({ status: "pending" })
					.where(eq(ProviderTaxConfiguration.providerId, f.providerId))
				await expect(prepareStandardCommercialAgreement(f.request)).rejects.toThrow(
					"verified_identity_and_tax_required"
				)
				await db
					.update(ProviderCommercialLine)
					.set({ collectionModel: "platform_collect" })
					.where(eq(ProviderCommercialLine.providerId, f.providerId))
				await expect(prepareStandardCommercialAgreement(f.request)).rejects.toThrow(
					"declare_collection_first"
				)
			}))
		it("rolls back the whole proposal if audit fails", () =>
			rollback(async () => {
				const f = await fixture()
				await db.execute(
					sql`ALTER TABLE "ProviderAuditLog" ADD CONSTRAINT "synthetic_standard_audit_failure" CHECK (action <> 'commercial_agreement.standard_prepared') NOT VALID`
				)
				await expect(prepareStandardCommercialAgreement(f.request)).rejects.toThrow()
				expect(
					await db
						.select()
						.from(ProviderCommercialAgreement)
						.where(eq(ProviderCommercialAgreement.providerId, f.providerId))
				).toHaveLength(0)
			}))
		it("keeps disabled generation closed without requiring schema reads", async () => {
			vi.stubEnv("FASTT_AGREEMENT_AUTOGENERATION_ENABLED", "false")
			await expect(prepareStandardCommercialAgreement({})).rejects.toThrow(
				"standard_agreement_generation_disabled"
			)
		})
		it("presents and accepts only the exact proposal inside the existing authorized cohort", () =>
			rollback(async () => {
				const f = await fixture()
				const prepared = await prepareStandardCommercialAgreement(f.request)
				const offer = {
					providerId: f.providerId,
					actorUserId: f.signer,
					agreementId: prepared.agreement.id,
					termsHash: prepared.agreement.termsHash!,
				}
				await expect(presentStandardCommercialAgreement(offer)).rejects.toThrow(
					"commercial_agreements_disabled"
				)
				vi.stubEnv("FASTT_TOUR_AGREEMENT_PROVIDER_IDS", f.providerId)
				await presentStandardCommercialAgreement(offer)
				const acceptance = {
					providerId: f.providerId,
					userId: f.signer,
					agreementId: offer.agreementId,
					termsHash: offer.termsHash,
					consent: true,
				}
				await expect(acceptCommercialAgreement(acceptance)).rejects.toThrow(
					"reauthentication_required"
				)
				await expect(
					acceptCommercialAgreement({
						...acceptance,
						consent: false,
						standardAcceptanceMfaVerified: true,
					})
				).rejects.toThrow("consent_required")
				await expect(
					acceptCommercialAgreement({
						...acceptance,
						userId: f.reviewer,
						standardAcceptanceMfaVerified: true,
					})
				).rejects.toThrow("authorized_signer_required")
				const accepted = await acceptCommercialAgreement({
					...acceptance,
					standardAcceptanceMfaVerified: true,
				})
				expect(accepted.status).toBe("accepted")
				expect(accepted.acceptanceHash).toBe(offer.termsHash)
				expect(
					(await acceptCommercialAgreement({ ...acceptance, standardAcceptanceMfaVerified: true }))
						.id
				).toBe(accepted.id)
			}))
		it("revalidates revoked authority after an offer is presented", () =>
			rollback(async () => {
				const f = await fixture()
				vi.stubEnv("FASTT_TOUR_AGREEMENT_PROVIDER_IDS", f.providerId)
				const prepared = await prepareStandardCommercialAgreement(f.request)
				await presentStandardCommercialAgreement({
					providerId: f.providerId,
					actorUserId: f.signer,
					agreementId: prepared.agreement.id,
					termsHash: prepared.agreement.termsHash!,
				})
				await revokeSigningAuthorization(
					{
						providerId: f.providerId,
						authorizationId: f.authorization.id,
						reason: "Synthetic mandate revoked",
					},
					f.reviewer
				)
				await expect(
					acceptCommercialAgreement({
						providerId: f.providerId,
						userId: f.signer,
						agreementId: prepared.agreement.id,
						termsHash: prepared.agreement.termsHash!,
						consent: true,
						standardAcceptanceMfaVerified: true,
					})
				).rejects.toThrow("signer_authorization_required")
			}))
		it("requires approvals for the exact saved revision and preserves their history", () =>
			rollback(async () => {
				const f = await fixture()
				await governAgreementTemplate(
					{
						action: "retire",
						templateId: f.template.id,
						expectedRevision: 2,
						confirmed: true,
						reason: "Synthetic fixture retirement",
					},
					f.reviewer
				)
				const draft = {
					key: `${f.template.key}-governed`,
					label: "Synthetic governed template",
					status: "draft",
					version: 1,
					scope: f.published.scope,
					terms,
				}
				const saved = await saveAgreementTemplateDraft({ draft, expectedRevision: 0 }, f.reviewer)
				await expect(
					governAgreementTemplate(
						{ action: "publish", templateId: saved.id, expectedRevision: 1, confirmed: true },
						f.reviewer
					)
				).rejects.toThrow("template_approvals_required")
				await governAgreementTemplate(
					{
						action: "approve",
						templateId: saved.id,
						expectedRevision: 1,
						area: "policy",
						reference: "synthetic-policy-first",
					},
					f.reviewer
				)
				await saveAgreementTemplateDraft(
					{ draft: { ...draft, label: "Synthetic revised terms" }, expectedRevision: 1 },
					f.reviewer
				)
				await expect(
					governAgreementTemplate(
						{ action: "publish", templateId: saved.id, expectedRevision: 2, confirmed: true },
						f.reviewer
					)
				).rejects.toThrow("template_approvals_required")
				for (const area of ["policy", "finance", "tour_operations"])
					await governAgreementTemplate(
						{
							action: "approve",
							templateId: saved.id,
							expectedRevision: 2,
							area,
							reference: `synthetic-${area}`,
						},
						f.reviewer
					)
				const published = await governAgreementTemplate(
					{ action: "publish", templateId: saved.id, expectedRevision: 2, confirmed: true },
					f.reviewer
				)
				expect(published.status).toBe("published")
				expect(
					await db
						.select()
						.from(CommercialAgreementTemplateApproval)
						.where(eq(CommercialAgreementTemplateApproval.templateId, saved.id))
				).toHaveLength(4)
				await expect(
					db.transaction((tx) =>
						tx
							.delete(CommercialAgreementTemplateApproval)
							.where(eq(CommercialAgreementTemplateApproval.templateId, saved.id))
					)
				).rejects.toThrow("agreement_template_approval_immutable")
			}))
		it("does not publish overlapping coverage even with three approvals", () =>
			rollback(async () => {
				const f = await fixture()
				const draft = {
					key: `${f.template.key}-overlap`,
					label: "Synthetic overlap",
					status: "draft",
					version: 1,
					scope: f.published.scope,
					terms,
				}
				const saved = await saveAgreementTemplateDraft({ draft, expectedRevision: 0 }, f.reviewer)
				for (const area of ["policy", "finance", "tour_operations"])
					await governAgreementTemplate(
						{
							action: "approve",
							templateId: saved.id,
							expectedRevision: 1,
							area,
							reference: `synthetic-${area}`,
						},
						f.reviewer
					)
				await expect(
					governAgreementTemplate(
						{ action: "publish", templateId: saved.id, expectedRevision: 1, confirmed: true },
						f.reviewer
					)
				).rejects.toThrow("template_coverage_conflict")
			}))
		it("serializes concurrent retries into one prepared proposal", async () => {
			// The dedicated database is discarded after certification; immutable synthetic history remains until then.
			const f = await fixture()
			try {
				const results = await Promise.all([
					prepareStandardCommercialAgreement(f.request),
					prepareStandardCommercialAgreement(f.request),
				])
				expect(results[0].agreement.id).toBe(results[1].agreement.id)
				expect(results.filter((r) => r.reused)).toHaveLength(1)
				expect(
					await db
						.select()
						.from(ProviderCommercialAgreement)
						.where(eq(ProviderCommercialAgreement.providerId, f.providerId))
				).toHaveLength(1)
			} finally {
				await db
					.update(CommercialAgreementTemplate)
					.set({
						status: "retired",
						revision: 3,
						payloadJson: { ...f.published, status: "retired" },
					})
					.where(eq(CommercialAgreementTemplate.id, f.template.id))
			}
		})
	}
)
