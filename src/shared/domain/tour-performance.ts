// Same precedence for financial rehearsal and internal reputation.
// A reported completion still needs independent corroboration for reputation.
export function tourPerformance(
	booking: {
		status: string | null
		noShowAt: Date | null
		checkedInAt: Date | null
		checkedOutAt: Date | null
	},
	report: { reference: string } | null | undefined
) {
	const status =
		booking.status === "cancelled"
			? "cancelled"
			: booking.noShowAt
				? "no_show"
				: booking.checkedOutAt && report
					? "completed"
					: booking.checkedInAt
						? "checked_in"
						: "pending"
	return { status, evidenceId: report?.reference ?? null } as const
}
