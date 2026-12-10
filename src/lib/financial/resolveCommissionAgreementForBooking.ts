import {
	resolveBookingCommercialLineFromRows,
	resolveCommissionAgreement,
	COMMISSION_AGREEMENT_VERSION_UNDECLARED,
	type ResolvedCommissionAgreement,
} from "@/lib/financial/commissionAgreement"
import { snapshotProduct, variantProduct } from "@/lib/financial/providerFinanceLineAggregate"
import { listProviderCommercialLines } from "@/lib/verification/commercial-lines"
import { and, Booking, BookingLineItem, db, eq, Variant } from "@/shared/infrastructure/db/compat"
import { ProviderCommercialAgreement } from "@/shared/infrastructure/db/schema/tables"

/**
 * DB-backed resolver for the commission write path: the booking line comes from the line item
 * product snapshot; the agreement only counts when the provider has enrolled that line.
 */
export async function resolveCommissionAgreementForBooking(input: {
	providerId: string
	bookingId: string
}): Promise<ResolvedCommissionAgreement> {
	const [rows, lines] = await Promise.all([
		db
			.select({
				pricingBreakdownJson: BookingLineItem.pricingBreakdownJson,
				productType: snapshotProduct.productType,
				productTypeFallback: variantProduct.productType,
			})
			.from(BookingLineItem)
			.innerJoin(Booking, eq(Booking.id, BookingLineItem.bookingId))
			.leftJoin(snapshotProduct, eq(snapshotProduct.id, BookingLineItem.productIdSnapshot))
			.leftJoin(Variant, eq(Variant.id, BookingLineItem.variantId))
			.leftJoin(variantProduct, eq(variantProduct.id, Variant.productId))
			.where(
				and(
					eq(BookingLineItem.bookingId, input.bookingId),
					eq(Booking.providerId, input.providerId)
				)
			),
		listProviderCommercialLines(input.providerId).catch(() => []),
	])
	const commercialLine = resolveBookingCommercialLineFromRows(rows)
	if (commercialLine === "tour") {
		const snapshots = rows.map((row) => (row.pricingBreakdownJson as any)?.commercialAgreement)
		const frozen = snapshots[0]
		const undeclared = { commercialLine, agreementVersion: COMMISSION_AGREEMENT_VERSION_UNDECLARED }
		if (
			!frozen?.id ||
			!frozen.termsHash ||
			!snapshots.every(
				(item) =>
					item?.id === frozen.id &&
					item?.version === frozen.version &&
					item?.termsHash === frozen.termsHash
			)
		)
			return undeclared
		const [agreement] = await db
			.select()
			.from(ProviderCommercialAgreement)
			.where(
				and(
					eq(ProviderCommercialAgreement.id, frozen.id),
					eq(ProviderCommercialAgreement.providerId, input.providerId),
					eq(ProviderCommercialAgreement.status, "accepted")
				)
			)
		if (
			!agreement ||
			agreement.version !== frozen.version ||
			agreement.termsHash !== frozen.termsHash ||
			agreement.acceptanceHash !== frozen.termsHash
		)
			return undeclared
		const percent = Number(frozen.commissionPercent)
		if (
			!Number.isFinite(percent) ||
			percent < 0 ||
			percent > 100 ||
			!/^[A-Z]{3}$/.test(frozen.currency)
		)
			return undeclared
		return {
			commercialLine,
			agreementVersion: `tour:${agreement.id}:v${agreement.version}:${agreement.termsHash}`,
			commissionRate: percent / 100,
			currency: frozen.currency,
		}
	}
	return resolveCommissionAgreement({
		commercialLine,
		enrolledLines: lines.map((entry) => entry.line),
	})
}
