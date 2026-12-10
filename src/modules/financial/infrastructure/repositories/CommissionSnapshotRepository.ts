import {
	and,
	CommissionSnapshot as CommissionSnapshotTable,
	db,
	desc,
	eq,
	inArray,
	sql,
} from "@/shared/infrastructure/db/compat"

import type {
	CommissionSnapshotCreateInput,
	CommissionSnapshotRepositoryPort,
} from "../../application/ports/ProviderFinanceRepositoryPort"
import type { CommissionSnapshot } from "../../domain/commission-snapshot"

function map(row: any): CommissionSnapshot {
	return {
		id: String(row.id),
		bookingId: String(row.bookingId),
		providerId: String(row.providerId),
		commercialLine: row.commercialLine
			? (String(row.commercialLine) as CommissionSnapshot["commercialLine"])
			: null,
		agreementVersion: row.agreementVersion ? String(row.agreementVersion) : null,
		commissionRate: Number(row.commissionRate ?? 0),
		commissionAmount: Number(row.commissionAmount ?? 0),
		basis: String(row.basis) as CommissionSnapshot["basis"],
		currency: String(row.currency ?? "").toUpperCase(),
		snapshotAt: new Date(row.snapshotAt),
		createdAt: new Date(row.createdAt),
	}
}

export class CommissionSnapshotRepository implements CommissionSnapshotRepositoryPort {
	async findByProvider(params: {
		providerId: string
		bookingIds?: string[]
		limit?: number
	}): Promise<CommissionSnapshot[]> {
		const providerId = String(params.providerId ?? "").trim()
		if (!providerId) return []
		const filters = [eq(CommissionSnapshotTable.providerId, providerId)]
		const bookingIds = Array.from(new Set((params.bookingIds ?? []).map(String).filter(Boolean)))
		if (bookingIds.length) filters.push(inArray(CommissionSnapshotTable.bookingId, bookingIds))
		const rows = await db
			.select()
			.from(CommissionSnapshotTable)
			.where(and(...filters))
			.orderBy(desc(CommissionSnapshotTable.snapshotAt))
			.limit(Math.max(1, Math.min(Number(params.limit ?? 500), 1000)))

		return rows.map(map)
	}

	async createIfAbsent(input: CommissionSnapshotCreateInput): Promise<{
		snapshot: CommissionSnapshot
		created: boolean
	}> {
		return db.transaction(async (tx) => {
			await tx.execute(
				sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([input.providerId, input.bookingId, "commission"])}, 0))`
			)
			const [stored] = await tx
				.select()
				.from(CommissionSnapshotTable)
				.where(
					and(
						eq(CommissionSnapshotTable.providerId, input.providerId),
						eq(CommissionSnapshotTable.bookingId, input.bookingId)
					)
				)
			if (stored) {
				const existing = map(stored)
				if (
					existing.commissionRate !== input.commissionRate ||
					existing.commissionAmount !== input.commissionAmount ||
					existing.currency !== input.currency ||
					existing.commercialLine !== input.commercialLine ||
					existing.agreementVersion !== input.agreementVersion ||
					existing.basis !== input.basis
				)
					throw Error("COMMISSION_SNAPSHOT_CONFLICT")
				return { snapshot: existing, created: false }
			}
			const row = { ...input, id: input.id ?? crypto.randomUUID(), createdAt: new Date() }
			await tx.insert(CommissionSnapshotTable).values({
				id: row.id,
				bookingId: row.bookingId,
				providerId: row.providerId,
				commercialLine: row.commercialLine,
				agreementVersion: row.agreementVersion,
				commissionRate: row.commissionRate,
				commissionAmount: row.commissionAmount,
				basis: row.basis,
				currency: row.currency,
				snapshotAt: row.snapshotAt,
				createdAt: row.createdAt,
			})

			return { snapshot: map(row), created: true }
		})
	}
}
