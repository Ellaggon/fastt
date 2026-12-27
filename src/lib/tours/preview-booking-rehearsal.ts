import { workersRehearsalHost } from "@/lib/platform/workers-evaluation-isolation"
import { and, db, eq, Product } from "@/shared/infrastructure/db/compat"

export function isWorkersTourRehearsal(request: Request) {
	return (
		process.env.FASTT_WORKERS_PROFILE === "rehearsal" &&
		process.env.FASTT_DATA_ENV === "staging" &&
		new URL(request.url).hostname === workersRehearsalHost
	)
}

export function previewTourBookingRehearsal(input: {
	request: Request
	user?: { email?: string | null } | null
	providerId?: string | null
	productId?: string | null
	variantId?: string | null
	departureDate?: string | null
}) {
	const env = process.env
	return Boolean(
		isWorkersTourRehearsal(input.request) &&
		env.FASTT_WORKERS_REHEARSAL_TRAVELER &&
		input.user?.email?.trim().toLowerCase() === env.FASTT_WORKERS_REHEARSAL_TRAVELER &&
		input.providerId &&
		input.providerId === env.FASTT_WORKERS_REHEARSAL_PROVIDER &&
		input.productId &&
		input.productId === env.FASTT_WORKERS_REHEARSAL_PRODUCT &&
		input.variantId &&
		input.variantId === env.FASTT_WORKERS_REHEARSAL_VARIANT &&
		input.departureDate &&
		input.departureDate === env.FASTT_WORKERS_REHEARSAL_DEPARTURE
	)
}

export function previewTourBookingFixtureEligibility() {
	return and(
		eq(Product.dataClass, "fixture"),
		eq(Product.providerId, process.env.FASTT_WORKERS_REHEARSAL_PROVIDER ?? ""),
		eq(Product.id, process.env.FASTT_WORKERS_REHEARSAL_PRODUCT ?? "")
	)
}

export async function previewTourUploadAllowed(input: {
	request: Request
	email: string
	providerId: string
	productId: string
}) {
	if (!isWorkersTourRehearsal(input.request)) return true
	const env = process.env
	if (
		!env.FASTT_WORKERS_REHEARSAL_UPLOADER ||
		input.email.trim().toLowerCase() !== env.FASTT_WORKERS_REHEARSAL_UPLOADER ||
		input.providerId !== env.FASTT_WORKERS_REHEARSAL_PROVIDER ||
		input.productId !== env.FASTT_WORKERS_REHEARSAL_PRODUCT ||
		!env.R2_PUBLIC_BASE_URL
	)
		return false
	const [fixture] = await db
		.select({ id: Product.id })
		.from(Product)
		.where(previewTourBookingFixtureEligibility())
		.limit(1)
	return Boolean(fixture)
}
