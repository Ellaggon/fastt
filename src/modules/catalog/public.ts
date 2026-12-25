// Public API for the catalog module.
// External consumers MUST import from "@/modules/catalog/public".
// NOTE: Infrastructure exports exist only to support composition-root wiring (container).

// Application use-cases
export * from "./application/use-cases/create-provider"
export * from "./application/use-cases/create-product-subtype"
export * from "./application/use-cases/delete-product"
export * from "./application/use-cases/delete-product-service"
export * from "./application/use-cases/sync-product-services"
export * from "./application/use-cases/update-product-service"
export * from "./application/use-cases/update-product-subtype"

// Provider V2 (parallel system)
export { registerProviderV2 } from "./application/use-cases/provider-v2/register-provider-v2"
export { upsertProviderProfileV2 } from "./application/use-cases/provider-v2/upsert-provider-profile-v2"
export { updateProviderIdentityV2 } from "./application/use-cases/provider-v2/update-provider-identity-v2"
export { setProviderVerificationV2 } from "./application/use-cases/provider-v2/set-provider-verification-v2"

// Product (canonical system)
export { geoPlaceCompatibilityError, isGeoPlaceCompatible } from "./domain/geo-place-compatibility"
export type { GeoPlaceType } from "./domain/geo-place-compatibility"

export { createProduct } from "./application/use-cases/product/create-product"
export {
	saveTourPresentation,
	TourPresentationError,
} from "./application/use-cases/product/save-tour-presentation"
export type {
	TourPresentationInput,
	TourPresentationRepositoryPort,
} from "./application/use-cases/product/save-tour-presentation"
export { upsertProductContent } from "./application/use-cases/product/upsert-product-content"
export { upsertProductLocation } from "./application/use-cases/product/upsert-product-location"
export {
	evaluateProductReadiness,
	type ProductReadinessValidationError,
} from "./application/use-cases/product/evaluate-product-readiness"
export { publishProduct } from "./application/use-cases/product/publish-product"
export { createVerifiedProductReview } from "./application/use-cases/create-verified-product-review"
export { moderateProductReview } from "./application/use-cases/moderate-product-review"
export { createTourPrivateRequest } from "./application/use-cases/create-tour-private-request"
export { transitionTourPrivateRequest } from "./application/use-cases/transition-tour-private-request"
export { recordMarketplaceEvent } from "./application/use-cases/record-marketplace-event"
export type {
	ProductFullAggregate,
	ProductVariantsAggregate,
	VariantFullAggregate,
} from "./application/queries/getProductFullAggregate"
export type { ProviderFullAggregate } from "./application/queries/getProviderFullAggregate"

// Variant (CAPA 3)
export * from "./application/use-cases/variant/create-variant"
export * from "./application/use-cases/variant/set-variant-capacity"
export * from "./application/use-cases/variant/attach-hotel-room-subtype"
export * from "./application/use-cases/variant/evaluate-variant-readiness"
export * from "./application/use-cases/variant/update-variant-lifecycle"
export * from "./application/use-cases/variant/set-variant-sales-enabled"
export * from "./application/use-cases/variant/delete-variant"

// Application ports (types/interfaces)
export * from "./application/ports/HotelAmenityQueryRepositoryPort"
export * from "./application/ports/VariantRoomProfileRepositoryPort"
export * from "./application/ports/ProductImageRepositoryPort"
export * from "./application/ports/ProductRepositoryPort"
export * from "./application/ports/ProductServiceQueryRepositoryPort"
export * from "./application/ports/ProductServiceRepositoryPort"
export * from "./application/ports/ProviderV2RepositoryPort"
export * from "./application/ports/TourTrustRepositoryPort"
export * from "./application/ports/VariantManagementRepositoryPort"

// Lazy exports: these use-cases import external libs (AWS SDK). Keep module import side-effect free.
export type UpdateProductImagesParams = Parameters<
	typeof import("./application/use-cases/update-product-images").updateProductImages
>[0]

export async function updateProductImages(params: UpdateProductImagesParams) {
	const { updateProductImages } = await import("./application/use-cases/update-product-images")
	return updateProductImages(params)
}

// Runtime queries (wired in container). Kept as async wrappers so importing this public API
// doesn't eagerly load the container/DB in unit tests.
export async function resolveHotelAmenities(roomIds: string[]) {
	const { resolveHotelAmenities } = await import("@/container")
	return resolveHotelAmenities(roomIds)
}

export async function resolveHotelType(ids: string[]) {
	const { resolveHotelType } = await import("@/container")
	return resolveHotelType(ids)
}

export async function resolveProductImages(productId: string) {
	const { resolveProductImages } = await import("@/container")
	return resolveProductImages(productId)
}

export async function resolveProductServices(productId: string) {
	const { resolveProductServices } = await import("@/container")
	return resolveProductServices(productId)
}

export async function getProductById(productId: string) {
	const { getProductById } = await import("@/container")
	return getProductById(productId)
}

export async function getProductAggregate(productId: string) {
	const { getProductAggregate } = await import("@/container")
	return getProductAggregate(productId)
}

export async function getProductFullAggregate(productId: string, providerId: string) {
	const { getProductFullAggregate } = await import("@/container")
	return getProductFullAggregate(productId, providerId)
}

export async function getProductVariantsAggregate(productId: string, providerId: string) {
	const { getProductVariantsAggregate } = await import("@/container")
	return getProductVariantsAggregate(productId, providerId)
}

export async function getVariantFullAggregate(
	productId: string,
	variantId: string,
	providerId: string
) {
	const { getVariantFullAggregate } = await import("@/container")
	return getVariantFullAggregate(productId, variantId, providerId)
}

export async function getProviderFullAggregate(providerId: string, currentUserId: string) {
	const { getProviderFullAggregate } = await import("@/container")
	return getProviderFullAggregate(providerId, currentUserId)
}

export async function listProductServiceConfigs(productId: string) {
	const { listProductServiceConfigs } = await import("@/container")
	return listProductServiceConfigs(productId)
}

export async function getProductServiceConfig(params: { productId: string; serviceId: string }) {
	const { getProductServiceConfig } = await import("@/container")
	return getProductServiceConfig(params)
}

export async function searchDestinations(params: { q: string; limit: number }) {
	const { searchDestinations } = await import("@/container")
	return searchDestinations(params)
}

export async function listMarketplaceHotelsByGeoPlace(params: {
	geoPlaceId: string
	limit?: number
}) {
	const { listMarketplaceHotelsByGeoPlace } = await import("@/container")
	return listMarketplaceHotelsByGeoPlace(params)
}

export {
	listTourPrivateRequests,
	findTourPrivateRequest,
	countPendingTourPrivateRequests,
	privateRequestStatuses,
	type PrivateRequestStatus,
} from "./infrastructure/repositories/TourPrivateRequestQueryRepository"

export {
	EXPERIENCE_FORMATS,
	ExperienceFormatError,
	isExperienceFormat,
	experienceFormatReady,
	experienceProgramMinimum,
	experienceFormatSnapshot,
} from "@/shared/domain/experience-format"
export type { ExperienceFormat } from "@/shared/domain/experience-format"

export async function declareExperienceFormat(input: {
	productId: string
	providerId: string
	actorUserId: string
	expectedClassificationRevision?: number
	experienceFormat: import("@/shared/domain/experience-format").ExperienceFormat
}) {
	const { ExperienceFormatRepository } =
		await import("./infrastructure/repositories/ExperienceFormatRepository")
	return new ExperienceFormatRepository().declare(input)
}

export { productLocationSchema } from "./application/schemas/product/productLocationSchema"
export { tourReputation, type TourOutcome } from "./domain/tour-reputation"
