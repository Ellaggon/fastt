import type { APIRoute } from "astro"
import { GetObjectCommand } from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { r2 } from "@/container/shared.container"
import { getProviderIdFromRequest } from "@/lib/auth/getProviderIdFromRequest"
import { getUserFromRequest } from "@/lib/auth/getUserFromRequest"
import {
	isWorkersTourRehearsal,
	previewTourUploadAllowed,
} from "@/lib/tours/preview-booking-rehearsal"

export const GET: APIRoute = async ({ request, params }) => {
	const key = params.key ?? ""
	const [prefix, productId, filename, ...rest] = key.split("/")
	if (
		!isWorkersTourRehearsal(request) ||
		prefix !== "products" ||
		!productId ||
		!filename ||
		!/^[a-f0-9-]{36}\.(?:png|jpe?g|webp)$/i.test(filename) ||
		rest.length
	)
		return new Response(null, { status: 404 })
	const user = await getUserFromRequest(request)
	if (!user?.email) return new Response(null, { status: 404 })
	const providerId = await getProviderIdFromRequest(request)
	if (
		!providerId ||
		!(await previewTourUploadAllowed({ request, email: user.email, providerId, productId }))
	)
		return new Response(null, { status: 404 })
	const url = await getSignedUrl(
		r2,
		new GetObjectCommand({
			Bucket: process.env.R2_BUCKET_NAME,
			Key: key,
			ResponseContentDisposition: "inline",
		}),
		{ expiresIn: 60 }
	)
	return new Response(null, {
		status: 302,
		headers: { "Location": url, "Cache-Control": "private, no-store" },
	})
}
