import type { ResolvedCommissionAgreement } from "@/lib/financial/commissionAgreement"
import { isCommissionAgreementDeclared } from "@/lib/financial/commissionAgreement"

import type { CommissionSnapshot } from "../../domain/commission-snapshot"
import type {
	CommissionSnapshotCreateInput,
	CommissionSnapshotRepositoryPort,
} from "../ports/ProviderFinanceRepositoryPort"

export type CommissionAgreementResolver = (input: {
	providerId: string
	bookingId: string
}) => Promise<ResolvedCommissionAgreement>

export type CreateCommissionSnapshotInput = Omit<
	CommissionSnapshotCreateInput,
	"commercialLine" | "agreementVersion"
>

/**
 * Single write path for commission snapshots. The commercial line and agreement version are
 * never supplied by the caller: they are resolved from the booking's immutable line snapshot
 * and the provider's accepted lines, so a snapshot cannot be frozen under the wrong agreement.
 */
export async function createCommissionSnapshotForBooking(
	deps: {
		commissionSnapshots: CommissionSnapshotRepositoryPort
		resolveAgreement: CommissionAgreementResolver
	},
	input: CreateCommissionSnapshotInput
): Promise<{
	snapshot: CommissionSnapshot
	created: boolean
	agreement: ResolvedCommissionAgreement
}> {
	const agreement = await deps.resolveAgreement({
		providerId: input.providerId,
		bookingId: input.bookingId,
	})
	if (!agreement.commercialLine || !isCommissionAgreementDeclared(agreement.agreementVersion))
		throw Error("COMMISSION_AGREEMENT_REQUIRED")
	if (
		agreement.commissionRate !== undefined &&
		(input.commissionRate !== agreement.commissionRate || input.currency !== agreement.currency)
	)
		throw Error("COMMISSION_AGREEMENT_MISMATCH")
	if (
		!Number.isFinite(input.commissionRate) ||
		input.commissionRate < 0 ||
		input.commissionRate > 1 ||
		!Number.isFinite(input.commissionAmount) ||
		input.commissionAmount < 0 ||
		(input.commissionRate === 0 && input.commissionAmount !== 0)
	)
		throw Error("COMMISSION_AMOUNT_INVALID")
	const result = await deps.commissionSnapshots.createIfAbsent({
		...input,
		commercialLine: agreement.commercialLine,
		agreementVersion: agreement.agreementVersion,
	})
	return { ...result, agreement }
}
