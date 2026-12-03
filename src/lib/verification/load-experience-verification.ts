import { getProviderSessionSurfaceFromRequest } from "@/lib/auth/providerSessionSurface"
import { productRepository } from "@/container"
import { getProductVerticalEntry } from "@/lib/catalog/productVerticalRegistry"
import { loadProviderVerificationWorkspace } from "@/lib/provider-verification-workspace"

export async function loadExperienceVerification(request: Request, url: URL, productId: string) {
	const session = await getProviderSessionSurfaceFromRequest(request)
	if (!session)
		return new Response(null, {
			status: 302,
			headers: {
				Location: `/SignInPage?${new URLSearchParams({ returnTo: url.pathname + url.search })}`,
			},
		})
	const product = await productRepository.ensureProductOwnedByProvider(
		productId,
		session.providerId
	)
	if (!product || getProductVerticalEntry(product.productType).vertical !== "tour")
		return new Response("Experiencia no encontrada", { status: 404 })
	const modelUrl = new URL(url)
	modelUrl.searchParams.set("line", "tour")
	modelUrl.searchParams.set("experience", productId)
	const model = await loadProviderVerificationWorkspace({
		providerId: session.providerId,
		sessionPermissions: session.permissions,
		providerRoleLabel: "Operaciones",
		url: modelUrl,
		experienceWorkspace: true,
	})
	return { product, model }
}
