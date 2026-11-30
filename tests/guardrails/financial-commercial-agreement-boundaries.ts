/** Exact database write scopes for the commercial-agreement workflows. */
export const commercialAgreementWriteBoundaries = new Map<string, Set<string>>([
	[
		"src/modules/financial/infrastructure/repositories/CommercialAgreementRepository.ts",
		new Set([
			"CaseActivityEvent",
			"CaseTask",
			"ComplianceCase",
			"ProviderAuditLog",
			"ProviderCommercialAgreement",
		]),
	],
	[
		"src/modules/financial/infrastructure/repositories/StandardCommercialAgreementRepository.ts",
		new Set([
			"CaseActivityEvent",
			"CaseTask",
			"ComplianceCase",
			"ProviderAuditLog",
			"ProviderCommercialAgreement",
		]),
	],
	[
		"src/modules/financial/infrastructure/repositories/CommercialAgreementSignerRepository.ts",
		new Set(["AuditEvent", "CommercialAgreementSignerAuthorization"]),
	],
	[
		"src/modules/financial/infrastructure/repositories/CommercialAgreementTemplateGovernanceRepository.ts",
		new Set(["AuditEvent", "CommercialAgreementTemplate", "CommercialAgreementTemplateApproval"]),
	],
	[
		"src/modules/financial/infrastructure/repositories/CommercialAgreementTemplateRepository.ts",
		new Set(["AuditEvent", "CommercialAgreementTemplate"]),
	],
	[
		"src/modules/financial/infrastructure/repositories/AgreementRepresentativeAccessRepository.ts",
		new Set(["AuditEvent", "ProviderInvitation"]),
	],
	[
		"src/modules/financial/commercial-agreement-preparation.ts",
		new Set(["ProviderAuditLog", "ProviderCommercialLine"]),
	],
])
