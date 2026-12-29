import { routes } from "@/lib/routes"
import type { ProviderNavigationItemId } from "@/lib/dashboard/providerOperationalNavigation"
import { resolveProviderWorkspaceContext } from "@/lib/workspace/verticalContext"

export type GovernanceStatus =
	| "canonical"
	| "transitional"
	| "legacy"
	| "internal-only"
	| "public"
	| "planned"

export type OperationalContext =
	| "public-marketplace"
	| "provider-workspace"
	| "enterprise-operations"
	| "internal-admin"
	| "internal-ops"
	| "governance"
	| "support"

export type BackofficeRouteClassification = {
	pattern: string
	status: GovernanceStatus
	context: OperationalContext
	owner: string
	rationale: string
}

export type BackofficeShellClassification = {
	shell: string
	status: GovernanceStatus
	context: OperationalContext
	rule: string
}

export type EnterpriseNavigationItem = {
	/** Explicit identity when a legacy helper shares another item's destination. */
	id?: ProviderNavigationItemId
	label: string
	href: string
	status: Extract<GovernanceStatus, "canonical" | "transitional">
	level?: 1 | 2 | 3 | 4
	navGroup?: string
	summary?: string
}

export type EnterpriseNavigationSection = {
	title: string
	subtitle: string
	owner: string
	context: OperationalContext
	operationalIntent: string
	maturity: "operational" | "transitional"
	nextMaturity?: string
	items: EnterpriseNavigationItem[]
	planned?: readonly string[]
}

export type SidebarDisclosureMode =
	| "small-provider"
	| "professional-tools"
	| "scaled-provider"
	| "internal-admin"
	| "revenue-ops"

export type SidebarDisclosureContext = {
	mode: SidebarDisclosureMode
	activeHref?: string
	productTypes?: readonly string[]
}

export type RoomsAndRatesOwnership = "commercial" | "physical" | "financial"

export type RoomsAndRatesSurface = {
	label: string
	status: GovernanceStatus
	owner: string
	description: string
	href?: string
}

export type RoomsAndRatesOperationalLane = {
	title: string
	ownership: RoomsAndRatesOwnership
	status: "operational" | "transitional" | "planned"
	intent: string
	surfaces: readonly RoomsAndRatesSurface[]
}

export type OperationalContextMetadata = {
	label: string
	description: string
}

export type GovernanceStatusMetadata = {
	label: string
	description: string
	tone: "green" | "amber" | "slate"
}

function escapeRegExp(value: string): string {
	return value.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
}

function patternToRegExp(pattern: string): RegExp {
	const escaped = escapeRegExp(pattern)
		.replace(/\/\*\*/g, "(?:/.*)?")
		.replace(/:\w+/g, "[^/]+")
	return new RegExp(`^${escaped}$`)
}

export const backofficeShells: BackofficeShellClassification[] = [
	{
		shell: "WorkspaceLayout",
		status: "canonical",
		context: "enterprise-operations",
		rule: "Canonical shell for provider workspace and enterprise operational surfaces.",
	},
	{
		shell: "InternalAdminLayout",
		status: "canonical",
		context: "internal-admin",
		rule: "Canonical shell for internal admin surfaces; never used for provider workspace.",
	},
	{
		shell: "DashboardLayout",
		status: "canonical",
		context: "enterprise-operations",
		rule: "Compatibility alias that renders WorkspaceLayout; it must not own separate navigation.",
	},
	{
		shell: "UILayout",
		status: "public",
		context: "public-marketplace",
		rule: "Public marketplace shell only.",
	},
	{
		shell: "SearchLayout",
		status: "public",
		context: "public-marketplace",
		rule: "Public search/discovery shell only.",
	},
	{
		shell: "Layout",
		status: "transitional",
		context: "public-marketplace",
		rule: "Base shell for auth/public/simple pages; not a provider workspace shell.",
	},
	{
		shell: "ProviderOnboardingLayout",
		status: "canonical",
		context: "governance",
		rule: "Reduced setup shell for provider onboarding before a workspace exists; wraps Layout, not WorkspaceLayout.",
	},
]

export const operationalContextMetadata: Record<OperationalContext, OperationalContextMetadata> = {
	"public-marketplace": {
		label: "Public Marketplace",
		description: "Guest discovery and conversion surfaces.",
	},
	"provider-workspace": {
		label: "Espacio del proveedor",
		description: "Superficies de contenido y configuración física gestionadas por el proveedor.",
	},
	"enterprise-operations": {
		label: "Operación comercial",
		description: "Superficies comerciales, de reservas, finanzas y control operativo.",
	},
	"internal-admin": {
		label: "Administración interna",
		description: "Superficies de administración y gobernanza solo para plataforma.",
	},
	"internal-ops": {
		label: "Operaciones internas",
		description: "Diagnósticos, observabilidad y herramientas operativas.",
	},
	"governance": {
		label: "Gobernanza",
		description: "Organización, verificación y superficies de control del proveedor.",
	},
	"support": {
		label: "Support",
		description: "Support operations and knowledge workflows.",
	},
}

export const governanceStatusMetadata: Record<GovernanceStatus, GovernanceStatusMetadata> = {
	"canonical": {
		label: "Operational",
		description: "Canonical surface for the current operation.",
		tone: "green",
	},
	"transitional": {
		label: "Transitional",
		description: "Real governed surface; not yet the final enterprise module.",
		tone: "amber",
	},
	"legacy": {
		label: "Legacy",
		description: "Superficie aislada de compatibilidad; no pertenece a la navegación primaria.",
		tone: "slate",
	},
	"internal-only": {
		label: "Solo interno",
		description: "Oculto de la navegación del proveedor.",
		tone: "slate",
	},
	"public": {
		label: "Público",
		description: "Superficie pública o de autenticación.",
		tone: "slate",
	},
	"planned": {
		label: "Planned",
		description: "Roadmap marker only; not an active workspace.",
		tone: "slate",
	},
}

export const backofficeRouteClassifications: BackofficeRouteClassification[] = [
	{
		pattern: "/dashboard",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Command Center",
		rationale:
			"Resumen operativo del proveedor con preparación de servicios, accesos frecuentes y señales de continuidad.",
	},
	{
		pattern: "/catalog/accommodations",
		status: "legacy",
		context: "enterprise-operations",
		owner: "Command Center",
		rationale:
			"Ruta histórica del resumen de alojamientos; redirige al inicio canónico /dashboard.",
	},
	{
		pattern: "/catalog/tours",
		status: "canonical",
		context: "provider-workspace",
		owner: "Servicios",
		rationale: "Servicio de tours gestionado por el proveedor cuando ese rubro existe.",
	},
	{
		pattern: "/catalog/packages",
		status: "canonical",
		context: "provider-workspace",
		owner: "Servicios",
		rationale: "Servicio de paquetes gestionado por el proveedor cuando ese rubro existe.",
	},
	{
		pattern: "/catalog/limousines",
		status: "canonical",
		context: "provider-workspace",
		owner: "Servicios",
		rationale: "Servicio de traslados gestionado por el proveedor cuando ese rubro existe.",
	},
	{
		pattern: "/product",
		status: "legacy",
		context: "provider-workspace",
		owner: "Servicios",
		rationale:
			"Ruta legacy que redirige al servicio principal del proveedor o al vertical correspondiente por compatibilidad.",
	},
	{
		pattern: "/product/:id/rooms",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale:
			"Cliente-first room surface for one accommodation; providers manage room profiles from rooms routes.",
	},
	{
		pattern: "/product/:id/rooms/**",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale:
			"Rutas canónicas de creación, detalle, perfil, galería y disponibilidad de habitaciones para alojamientos.",
	},
	{
		pattern: "/product/**",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale:
			"Contenido, fotos, ubicación, detalles, reglas para huéspedes y vista previa antes de publicar.",
	},
	{
		pattern: "/rates/plans/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale: "Superficies comerciales centradas en tarifas, precios y condiciones.",
	},
	{
		pattern: "/rates/pricing-jobs/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale:
			"Detalle operativo y trazabilidad de trabajos asíncronos de precios iniciados desde Calendario o Tarifas.",
	},
	{
		pattern: "/rates/calendar/connections",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale:
			"Entrada contextual desde Calendario hacia las conexiones que afectan disponibilidad.",
	},
	{
		pattern: "/rates/calendar",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale:
			"Calendario operativo unificado para precio, cupo, vendibilidad, reglas de venta y condiciones aplicables.",
	},
	{
		pattern: "/rates/multi-calendar",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale:
			"Herramienta Pro para operar muchas tarifas por fecha sin reemplazar el calendario individual.",
	},
	{
		pattern: "/pricing",
		status: "legacy",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale: "Compat redirect hacia /rates/calendar; no exponer en navegación primaria.",
	},
	{
		pattern: "/pricing/rules",
		status: "legacy",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale:
			"Enlace legacy redirigido a /rates/multi-calendar?tab=rules; no exponer en navegación primaria.",
	},
	{
		pattern: "/pricing/calendar",
		status: "legacy",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale: "Superficie de calendario deprecada; no exponer en navegación primaria.",
	},
	{
		pattern: "/inventory/bulk",
		status: "legacy",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale:
			"Compat redirect hacia /rates/calendar con foco de disponibilidad; las operaciones de cupo viven en Calendario.",
	},
	{
		pattern: "/inventory",
		status: "legacy",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale:
			"Compat redirect hacia /rates/calendar con foco de disponibilidad; no exponer como navegación primaria.",
	},
	{
		pattern: "/booking/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Reservations",
		rationale: "Ciclo de vida de reservas basado en instantáneas contractuales.",
	},
	{
		pattern: "/financial/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale:
			"Operación financiera y conciliación con instantáneas seguras; no es contabilidad ni pasarela de pago.",
	},
	{
		pattern: "/provider/house-rules",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale:
			"Reglas visibles para huéspedes; no son precios, reglas de venta ni condiciones de reserva.",
	},
	{
		pattern: "/provider/settings/integrations/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Connectivity",
		rationale:
			"Workspace operativo de conexiones, sincronizaciones, mapeos e incidencias externas.",
	},
	{
		pattern: "/provider/support",
		status: "canonical",
		context: "governance",
		owner: "Provider Setup",
		rationale:
			"Canal de soporte del proveedor para consultas de verificación, cobros históricos y operación de cuenta.",
	},
	{
		pattern: "/provider/compliance/requests",
		status: "transitional",
		context: "governance",
		owner: "Provider Setup",
		rationale:
			"Canal piloto para responder solicitudes de información publicadas por el equipo de revisión.",
	},
	{
		pattern: "/provider/document-certification",
		status: "internal-only",
		context: "internal-ops",
		owner: "Quality Engineering",
		rationale:
			"Herramienta de certificación documental aislada para pruebas con un proveedor fixture; no es una superficie operativa ni aparece en navegación.",
	},
	{
		pattern: "/provider/settings/**",
		status: "canonical",
		context: "governance",
		owner: "Provider Setup",
		rationale:
			"Centro canónico de configuración del proveedor: identidad, cumplimiento, fiscalidad y equipo.",
	},
	{
		pattern: "/provider/onboarding/**",
		status: "canonical",
		context: "governance",
		owner: "Provider Setup",
		rationale:
			"Entrada guiada del proveedor antes de existir workspace operativo; usa shell reducido, no navegación diaria.",
	},
	{
		pattern: "/provider/tax-fees",
		status: "legacy",
		context: "governance",
		owner: "Provider Setup",
		rationale:
			"Legacy redirect hacia /provider/settings/tax-fees. Impuestos y cargos son setup comercial del proveedor; finanzas consume los snapshots resultantes.",
	},
	{
		pattern: "/analytics/**",
		status: "transitional",
		context: "enterprise-operations",
		owner: "Analytics & Performance",
		rationale: "Superficies iniciales de reporte; visibles como operación transicional.",
	},
	{
		pattern: "/system/integrations",
		status: "legacy",
		context: "enterprise-operations",
		owner: "Connectivity",
		rationale: "Legacy redirect hacia /provider/settings/integrations.",
	},
	{
		pattern: "/provider",
		status: "legacy",
		context: "governance",
		owner: "Provider Setup",
		rationale: "Legacy redirect hacia /provider/settings.",
	},
	{
		pattern: "/provider/profile",
		status: "legacy",
		context: "governance",
		owner: "Provider Setup",
		rationale: "Legacy redirect hacia /provider/settings/profile.",
	},
	{
		pattern: "/provider/register",
		status: "legacy",
		context: "governance",
		owner: "Provider Setup",
		rationale: "Legacy redirect hacia /provider/settings/profile.",
	},
	{
		pattern: "/provider/verification",
		status: "legacy",
		context: "governance",
		owner: "Provider Setup",
		rationale: "Legacy redirect hacia /provider/settings/verification.",
	},
	{
		pattern: "/agreements/**",
		status: "canonical",
		context: "public-marketplace",
		owner: "Commercial Agreements",
		rationale:
			"Portal autenticado para firmantes externos; mantiene el acceso a acuerdos separado del workspace operativo del proveedor.",
	},
	{
		pattern: "/admin/**",
		status: "internal-only",
		context: "internal-admin",
		owner: "Internal Admin",
		rationale:
			"Superficie administrativa de plataforma; no pertenece a la navegación del proveedor.",
	},
	{
		pattern: "/api/internal/observability/tours-rollout",
		status: "canonical",
		context: "internal-admin",
		owner: "Internal Admin / Tours Rollout",
		rationale:
			"Internal admin BFF for Tours canary health; consumed by /admin/tours/rollout before the observability catch-all.",
	},
	{
		pattern: "/api/internal/dashboard-summary",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Command Center",
		rationale: "Provider-facing BFF read model for the command center; legacy internal path.",
	},
	{
		pattern: "/api/internal/provider-summary",
		status: "transitional",
		context: "governance",
		owner: "Administration & Governance",
		rationale: "Provider-facing BFF read model for provider governance; legacy internal path.",
	},
	{
		pattern: "/api/internal/product-summary",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale: "Provider-facing BFF read model for property content.",
	},
	{
		pattern: "/api/internal/playbook-progress",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale: "Provider-facing BFF for launch and add-room playbook step progress and navigation.",
	},
	{
		pattern: "/api/internal/product-preparation-refresh",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale:
			"Provider-facing BFF that refreshes materialized preparation snapshots for dashboard cards.",
	},
	{
		pattern: "/api/internal/product-preparation-backfill",
		status: "internal-only",
		context: "internal-admin",
		owner: "Property Content",
		rationale: "Admin/maintenance backfill for preparation snapshots; not used by provider UI.",
	},
	{
		pattern: "/api/internal/rooms-summary",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale: "Provider-facing BFF for accommodation room cards and room readiness.",
	},
	{
		pattern: "/api/internal/room-summary",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale: "BFF del espacio de habitación y preparación visible para huéspedes.",
	},
	{
		pattern: "/api/internal/availability-summary",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale: "Provider-facing BFF read model for variant availability.",
	},
	{
		pattern: "/api/internal/inventory/recompute",
		status: "transitional",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale: "Provider-facing operational repair BFF; legacy internal path, not internal-only.",
	},
	{
		pattern: "/api/internal/provider-bookings-summary",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Reservations",
		rationale: "Provider-facing BFF read model for reservation operations.",
	},
	{
		pattern: "/api/internal/booking-summary",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Reservations",
		rationale: "Workspace BFF read model for booking detail.",
	},
	{
		pattern: "/api/internal/observability/**",
		status: "internal-only",
		context: "internal-ops",
		owner: "Operaciones internas / Observabilidad",
		rationale:
			"Los diagnósticos de observabilidad no deben ser destinos directos de navegación del proveedor.",
	},
	{
		pattern: "/api/internal/search/**",
		status: "internal-only",
		context: "internal-ops",
		owner: "Operaciones internas / Observabilidad",
		rationale: "Operaciones de búsqueda y salud quedan como superficies internas.",
	},
	{
		pattern: "/api/internal/inventory/**",
		status: "internal-only",
		context: "internal-ops",
		owner: "Operaciones internas / Observabilidad",
		rationale: "Diagnósticos y tareas de inventario quedan como superficies internas.",
	},
	{
		pattern: "/api/internal/financial/operations",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale:
			"Provider-facing BFF read model for financial operations and reconciliation visibility.",
	},
	{
		pattern: "/api/internal/financial/exceptions/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale:
			"Provider-facing BFF for persisted financial review workflow actions; not PSP execution.",
	},
	{
		pattern: "/api/internal/financial/exceptions",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale:
			"Provider-facing BFF read model for persisted plus derived financial review overlay.",
	},
	{
		pattern: "/api/internal/financial/review-events",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale: "Provider-facing BFF read model for financial review audit timeline.",
	},
	{
		pattern: "/api/internal/financial/references",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale:
			"Provider-facing BFF for financial evidence/reference visibility; not payment execution.",
	},
	{
		pattern: "/api/internal/financial/refund-handoffs/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale: "Provider-facing BFF for refund handoff review visibility; not refund execution.",
	},
	{
		pattern: "/api/internal/financial/reconciliation-queue",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale:
			"Provider-facing BFF read model for Stage 3 reconciliation comparison visibility; not PSP execution.",
	},
	{
		pattern: "/api/internal/financial/reconciliation-matches/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale:
			"Provider-facing BFF for marking reconciliation comparison review only; not financial finality.",
	},
	{
		pattern: "/api/internal/financial/transactions",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale: "Provider-facing BFF for persisted PSP evidence identity; not payment execution.",
	},
	{
		pattern: "/api/internal/financial/settlements",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale:
			"BFF visible para proveedor con evidencia de liquidación; no ejecuta pagos al proveedor.",
	},
	{
		pattern: "/api/internal/financial/provider-finance",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Payments & Finance",
		rationale:
			"BFF visible para proveedor con lectura financiera; no ejecuta pagos al proveedor ni contabilidad.",
	},
	{
		pattern: "/api/internal/financial/**",
		status: "internal-only",
		context: "internal-ops",
		owner: "Operaciones internas / Observabilidad",
		rationale:
			"Los diagnósticos financieros siguen como superficies internas hasta exponerse en la UX de finanzas.",
	},
	{
		pattern: "/api/internal/pricing/**",
		status: "internal-only",
		context: "internal-ops",
		owner: "Operaciones internas / Observabilidad",
		rationale: "Los diagnósticos de precios siguen como superficies internas.",
	},
	{
		pattern: "/api/internal/pricing-day-inspector",
		status: "internal-only",
		context: "internal-ops",
		owner: "Operaciones internas / Observabilidad",
		rationale: "El inspector diario de precios sigue como superficie interna de diagnóstico.",
	},
	{
		pattern: "/api/internal/**",
		status: "internal-only",
		context: "internal-ops",
		owner: "Operaciones internas / Observabilidad",
		rationale: "Las APIs internas no clasificadas quedan solo para operación interna.",
	},
	{
		pattern: "/api/admin/**",
		status: "internal-only",
		context: "internal-admin",
		owner: "Internal Admin",
		rationale: "Admin mutation APIs are internal governance surfaces.",
	},
	{
		pattern: "/api/auth/**",
		status: "public",
		context: "public-marketplace",
		owner: "Identity",
		rationale: "Authentication boundary shared by public and workspace access.",
	},
	{
		pattern: "/api/booking/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Reservations",
		rationale: "Booking lifecycle APIs.",
	},
	{
		pattern: "/api/trips/:bookingId/cancel",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale:
			"Guest cancellation is owner-scoped by Booking.userId and rejects cross-origin mutations.",
	},
	{
		pattern: "/api/trips/:bookingId",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Guest trip confirmation API; owner-scoped by Booking.userId.",
	},
	{
		pattern: "/api/reviews/**",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Verified review create and provider moderation APIs for tours trust.",
	},
	{
		pattern: "/api/telemetry/**",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Marketplace attribution telemetry for cross-sell funnels.",
	},
	{
		pattern: "/api/tours/**",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Guest private-request and provider transition APIs for private salidas.",
	},
	{
		pattern: "/api/inventory/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale: "Physical inventory APIs; variant-first ownership is legitimate here.",
	},
	{
		pattern: "/api/pricing/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale: "RatePlan-first pricing APIs.",
	},
	{
		pattern: "/api/rateplans/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale: "Rate plan management APIs.",
	},
	{
		pattern: "/api/rates/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale: "Rate plan read APIs.",
	},
	{
		pattern: "/api/policies/**",
		status: "canonical",
		context: "enterprise-operations",
		owner: "Rooms & Rates",
		rationale: "APIs comerciales de condiciones.",
	},
	{
		pattern: "/api/provider/tax-fees/**",
		status: "transitional",
		context: "governance",
		owner: "Provider Setup",
		rationale: "APIs de impuestos y cargos como setup del proveedor.",
	},
	{
		pattern: "/api/provider/support/**",
		status: "canonical",
		context: "governance",
		owner: "Provider Setup",
		rationale: "API del hilo de soporte del proveedor con el equipo Fastt.",
	},
	{
		pattern: "/api/admin/support/**",
		status: "internal-only",
		context: "internal-admin",
		owner: "Internal Admin",
		rationale: "API interna para responder y cerrar solicitudes de soporte del proveedor.",
	},
	{
		pattern: "/api/agreements/**",
		status: "canonical",
		context: "public-marketplace",
		owner: "Commercial Agreements",
		rationale:
			"Endpoints autenticados para representantes de acuerdos con alcance limitado y sin membresía operativa.",
	},
	{
		pattern: "/api/provider/**",
		status: "transitional",
		context: "governance",
		owner: "Provider Setup",
		rationale: "APIs de perfil y preferencias del proveedor.",
	},
	{
		pattern: "/api/providers/**",
		status: "transitional",
		context: "governance",
		owner: "Provider Setup",
		rationale: "APIs de perfil y verificación del proveedor.",
	},
	{
		pattern: "/api/onboarding/**",
		status: "canonical",
		context: "governance",
		owner: "Provider Setup",
		rationale:
			"APIs de sesión de preparación y diagnóstico de política comercial durante el onboarding.",
	},
	{
		pattern: "/api/product/**",
		status: "canonical",
		context: "provider-workspace",
		owner: "Contenido de alojamiento",
		rationale: "APIs de contenido de ofertas.",
	},
	{
		pattern: "/api/catalog/**",
		status: "canonical",
		context: "provider-workspace",
		owner: "Tour Catalog",
		rationale: "Tour discovery categories and related catalog metadata APIs.",
	},
	{
		pattern: "/api/products/**",
		status: "canonical",
		context: "provider-workspace",
		owner: "Contenido de alojamiento",
		rationale: "APIs de contenido, condiciones, servicios y oferta pública.",
	},
	{
		pattern: "/api/variant/**",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale: "Physical variant management APIs.",
	},
	{
		pattern: "/api/search-v2",
		status: "public",
		context: "public-marketplace",
		owner: "Search",
		rationale: "Public read-only search API.",
	},
	{
		pattern: "/api/destinations",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Public destination lookup API.",
	},
	{
		pattern: "/api/geocode",
		status: "transitional",
		context: "provider-workspace",
		owner: "Property Content",
		rationale: "Provider content geocoding helper.",
	},
	{
		pattern: "/api/upload/**",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale: "Provider content upload APIs.",
	},
	{
		pattern: "/api/uploads/**",
		status: "canonical",
		context: "provider-workspace",
		owner: "Property Content",
		rationale: "Provider content upload APIs.",
	},
	{
		pattern: "/api/cron/external-calendars",
		status: "internal-only",
		context: "internal-ops",
		owner: "Provider Integrations",
		rationale: "Scheduled external calendar sync worker; cron-secret auth only.",
	},
	{
		pattern: "/api/cron/provider-integrations",
		status: "internal-only",
		context: "internal-ops",
		owner: "Provider Integrations",
		rationale: "Scheduled connector sync worker; cron-secret auth only.",
	},
	{
		pattern: "/api/cron/provider-integration-maintenance",
		status: "internal-only",
		context: "internal-ops",
		owner: "Provider Integrations",
		rationale: "Bounded retention worker for completed integration operational data.",
	},
	{
		pattern: "/api/cron/**",
		status: "internal-only",
		context: "internal-ops",
		owner: "Platform Operations",
		rationale: "Cron entrypoints are platform-operated and must not be provider-facing.",
	},
	{
		pattern: "/api/ical/exports/:exportId.ics",
		status: "public",
		context: "public-marketplace",
		owner: "Provider Integrations",
		rationale: "Token-gated iCal export feed for external channel managers.",
	},
	{
		pattern: "/api/ical/**",
		status: "public",
		context: "public-marketplace",
		owner: "Provider Integrations",
		rationale: "Public calendar export surfaces authenticated by per-export token.",
	},
	{
		pattern: "/404",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Public error surface.",
	},
	{
		pattern: "/estado-servicio",
		status: "public",
		context: "public-marketplace",
		owner: "Platform Reliability",
		rationale:
			"Degraded-mode page when transient database connectivity prevents rendering the requested marketplace route.",
	},
	{
		pattern: "/rehearsal/**",
		status: "internal-only",
		context: "internal-ops",
		owner: "Platform Reliability",
		rationale: "Protected Cloudflare rehearsal surfaces for synthetic booking and private images.",
	},
	{
		pattern: "/SignInPage",
		status: "public",
		context: "public-marketplace",
		owner: "Identity",
		rationale: "Authentication entry point.",
	},
	{
		pattern: "/provider/invitations/accept",
		status: "public",
		context: "public-marketplace",
		owner: "Provider Setup",
		rationale:
			"Accept team invitation via emailed/shareable token; uses base Layout and sign-in returnTo before joining the provider workspace.",
	},
	{
		pattern: "/auth/callback",
		status: "public",
		context: "public-marketplace",
		owner: "Identity",
		rationale: "Authentication callback.",
	},
	{
		pattern: "/auth/reset-password",
		status: "public",
		context: "public-marketplace",
		owner: "Identity",
		rationale: "Password reset surface reached from recovery email links.",
	},
	{
		pattern: "/auth/mfa/**",
		status: "public",
		context: "public-marketplace",
		owner: "Identity",
		rationale:
			"TOTP enrollment and step-up verification for elevated internal sessions; uses base Layout outside provider/admin shells.",
	},
	{
		pattern: "/",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Consumer marketplace entry point.",
	},
	{
		pattern: "/hotels/**",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Consumer hotel discovery and detail routes.",
	},
	{
		pattern: "/homes/**",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Consumer whole-home discovery and detail routes.",
	},
	{
		pattern: "/destinos/**",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Canonical destination-scoped marketplace discovery.",
	},
	{
		pattern: "/buscar/**",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Canonical marketplace search results.",
	},
	{
		pattern: "/tours/**",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Consumer tour discovery and detail routes.",
	},
	{
		pattern: "/checkout/tours",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Guest tour checkout after an inventory hold.",
	},
	{
		pattern: "/help",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Guest guidance for searching, comparing, and managing tour bookings.",
	},
	{
		pattern: "/trips",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Authenticated guest trip list for confirmed bookings.",
	},
	{
		pattern: "/trips/:bookingId",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Guest trip confirmation surface after tour booking.",
	},
	{
		pattern: "/packages/**",
		status: "public",
		context: "public-marketplace",
		owner: "Public Marketplace",
		rationale: "Consumer package discovery and detail routes.",
	},
]

export const enterpriseNavigation: EnterpriseNavigationSection[] = [
	{
		title: "Inicio",
		subtitle: "Resumen operativo",
		owner: "Operación",
		context: "enterprise-operations",
		operationalIntent:
			"Resumen de preparación, salud operativa y accesos frecuentes del proveedor.",
		maturity: "operational",
		items: [
			{
				label: "Resumen",
				href: routes.dashboard(),
				status: "canonical",
				summary: "Preparación del proveedor, avance de catálogo y accesos rápidos.",
			},
		],
	},
	{
		title: "Servicios",
		subtitle: "Rubros del proveedor",
		owner: "Servicios",
		context: "provider-workspace",
		operationalIntent:
			"Gestiona solo los rubros activos del proveedor; los servicios no usados no aparecen en la operación diaria.",
		maturity: "operational",
		items: [
			{
				label: "Alojamiento",
				id: "accommodations",
				href: routes.accommodations(),
				status: "canonical",
				summary: "Ficha, fotos, descripción, ubicación, habitaciones y vista previa.",
			},
			{
				label: "Tours",
				href: routes.catalogTours(),
				status: "canonical",
				summary: "Experiencias, itinerario, punto de encuentro, cupos y horarios.",
			},
			{
				label: "Paquetes",
				href: routes.catalogPackages(),
				status: "canonical",
				summary: "Programas, días/noches, inclusiones, servicios y fotos.",
			},
			{
				label: "Traslados",
				href: routes.catalogLimousines(),
				status: "canonical",
				summary: "Vehículos, capacidad, zonas, recogida, dropoff y disponibilidad.",
			},
		],
	},
	{
		title: "Alojamiento",
		subtitle: "Habitaciones y reglas",
		owner: "Alojamiento",
		context: "provider-workspace",
		operationalIntent:
			"Gestiona herramientas específicas del alojamiento: habitaciones físicas y reglas para huéspedes.",
		maturity: "operational",
		items: [
			{
				label: "Habitaciones",
				id: "rooms",
				href: routes.rooms(),
				status: "canonical",
				summary: "Tipos de habitación, capacidad, fotos propias y contexto físico.",
			},
			{
				label: "Reglas para huéspedes",
				id: "house-rules",
				href: routes.providerHouseRules(),
				status: "canonical",
				summary:
					"Mascotas, fumar, horarios de silencio, llegada, salida y expectativas de estadía.",
			},
		],
	},
	{
		title: "Venta",
		subtitle: "Tarifas y operación diaria",
		owner: "Operaciones comerciales",
		context: "enterprise-operations",
		operationalIntent:
			"Gestiona cómo se venden las habitaciones: el contrato vive en las tarifas, la operación diaria en calendario y las herramientas de escala en Multicalendario.",
		maturity: "operational",
		items: [
			{
				label: "Tarifas",
				href: routes.rates(),
				status: "canonical",
				summary: "Precio base y cobertura contractual.",
			},
			{
				label: "Calendario de precios",
				href: routes.calendar(),
				status: "canonical",
				summary: "Precio, cupo y venta diaria.",
			},
			{
				label: "Multicalendario",
				href: routes.ratesMultiCalendar(),
				status: "canonical",
				level: 2,
				summary: "Operación Pro para varias tarifas.",
			},
		],
	},
	{
		title: "Reservas",
		subtitle: "Ciclo de vida y seguimiento",
		owner: "Operación de reservas",
		context: "enterprise-operations",
		operationalIntent:
			"Coordinación del ciclo de vida de reservas con instantáneas contractuales, precios, inventario y pagos en sus dominios.",
		maturity: "operational",
		items: [
			{
				label: "Reservas",
				href: routes.bookingList(),
				status: "canonical",
				summary: "Llegadas, estadías, salidas y cancelaciones.",
			},
			{
				label: "Cola day-of",
				href: routes.bookingDayOf(),
				status: "canonical",
				summary: "Manifiestos, presentación, no-show y vouchers de Tours.",
			},
		],
	},
	{
		title: "Finanzas",
		subtitle: "Conciliación y visibilidad financiera",
		owner: "Finanzas",
		context: "enterprise-operations",
		operationalIntent:
			"Operación financiera para conciliación, reembolsos, pagos, comisiones, impuestos y cargos.",
		maturity: "transitional",
		items: [
			{
				label: "Finanzas",
				href: routes.financialOperations(),
				status: "canonical",
				summary: "Bandeja, cobros, liquidaciones, pagos pendientes, reembolsos y excepciones.",
			},
		],
	},
	{
		title: "Analítica",
		subtitle: "Lectura operativa",
		owner: "Performance",
		context: "enterprise-operations",
		operationalIntent:
			"Reportes transicionales para leer rendimiento sin convertirlo en una plataforma analítica pesada.",
		maturity: "transitional",
		items: [
			{
				label: "Ingresos",
				href: routes.analyticsRevenue(),
				status: "transitional",
				summary: "Reporte inicial; no hay motor de revenue management activo.",
			},
			{
				label: "Rendimiento",
				href: routes.analyticsPerformance(),
				status: "transitional",
				summary: "KPIs iniciales; no es un módulo analítico avanzado.",
			},
			{
				label: "Ocupación",
				href: routes.analyticsOccupancy(),
				status: "transitional",
				summary: "Reporte inicial de ocupación.",
			},
		],
	},
	{
		title: "Distribución",
		subtitle: "Conectividad externa",
		owner: "Provider Integrations",
		context: "enterprise-operations",
		operationalIntent:
			"Conexiones, sincronizaciones, mapeos e incidencias de los sistemas externos del proveedor.",
		maturity: "operational",
		items: [
			{
				label: "Integraciones",
				href: routes.integrations(),
				status: "canonical",
				summary: "Conexiones externas y salud de sincronización.",
			},
		],
	},
	{
		title: "Configuración",
		subtitle: "Setup del proveedor",
		owner: "Provider Setup",
		context: "governance",
		operationalIntent:
			"Setup del proveedor fuera de la operación diaria: datos de cuenta, verificación, fiscalidad y equipo.",
		maturity: "operational",
		items: [
			{
				label: "Configuración",
				href: routes.settings(),
				status: "canonical",
				summary: "Resumen y datos de cuenta (perfil, fiscal, pagos, equipo).",
			},
			{
				label: "Verificación",
				href: routes.verification(),
				status: "canonical",
				summary: "Wizard de confianza: documentos KYC y estado de cuenta.",
			},
			{
				label: "Soporte",
				href: routes.providerSupport(),
				status: "canonical",
				summary: "Consultas del proveedor y respuestas del equipo Fastt.",
			},
			{
				label: "Fiscalidad",
				href: routes.taxFees(),
				status: "canonical",
				summary: "NIT/TIN, residencia e impuestos al huésped.",
			},
		],
	},
]

function isAdvancedSidebarItem(item: EnterpriseNavigationItem): boolean {
	return item.href === routes.ratesMultiCalendar()
}

function normalizedServiceTypes(context: SidebarDisclosureContext): Set<string> {
	return new Set(
		resolveProviderWorkspaceContext({ productTypes: context.productTypes }).availableVerticals
	)
}

function hasHotelService(context: SidebarDisclosureContext): boolean {
	return normalizedServiceTypes(context).has("hotel")
}

function shouldShowServiceItem(item: EnterpriseNavigationItem, context: SidebarDisclosureContext) {
	const serviceTypes = normalizedServiceTypes(context)
	if (item.href === routes.accommodations()) return serviceTypes.has("hotel")
	if (item.href === routes.catalogTours()) return serviceTypes.has("tour")
	if (item.href === routes.catalogPackages()) return serviceTypes.has("package")
	if (item.href === routes.catalogLimousines()) return serviceTypes.has("limousine")
	return true
}

function shouldShowSectionForDisclosure(
	section: EnterpriseNavigationSection,
	context: SidebarDisclosureContext
): boolean {
	if (section.title === "Alojamiento") return hasHotelService(context)
	if (context.mode !== "small-provider") return true
	return section.title !== "Analítica"
}

function shouldShowItemForDisclosure(
	item: EnterpriseNavigationItem,
	context: SidebarDisclosureContext
): boolean {
	if (!shouldShowServiceItem(item, context)) return false
	if (context.mode !== "small-provider") return true
	return !isAdvancedSidebarItem(item)
}

export function filterEnterpriseNavigationForDisclosure(
	sections: readonly EnterpriseNavigationSection[],
	context: SidebarDisclosureContext
): EnterpriseNavigationSection[] {
	return sections
		.filter((section) => shouldShowSectionForDisclosure(section, context))
		.map((section) => {
			const items = section.items.filter((item) => shouldShowItemForDisclosure(item, context))
			return {
				...section,
				items,
				planned: undefined,
			}
		})
		.filter((section) => section.items.length > 0)
}

export const salesOperationalMap: readonly RoomsAndRatesOperationalLane[] = [
	{
		title: "Capa comercial de producto y precios",
		ownership: "commercial",
		status: "operational",
		intent:
			"Responsabilidad centrada en tarifas para productos comerciales, cobertura de precios, automatización de precios y traspasos comerciales.",
		surfaces: [
			{
				label: "Tarifas",
				href: routes.rates(),
				status: "canonical",
				owner: "Venta",
				description:
					"Superficie explícita para mantener tarifas comerciales; precios por ocupación vive aquí como ajuste avanzado cuando esté disponible.",
			},
			{
				label: "Calendario de precios",
				href: routes.calendar(),
				status: "canonical",
				owner: "Venta",
				description:
					"Cobertura diaria de precios, brechas y edición rápida desde calendario; las reglas de precio pertenecen a este contexto.",
			},
			{
				label: "Multicalendario",
				href: routes.ratesMultiCalendar(),
				status: "canonical",
				owner: "Venta",
				description:
					"Superficie Pro para revisar muchas tarifas por fecha y abrir acciones masivas sin reemplazar el calendario individual.",
			},
		],
	},
	{
		title: "Capa de inventario físico",
		ownership: "physical",
		status: "operational",
		intent:
			"Responsabilidad de inventario físico por habitación, disponibilidad y capacidad de unidades; la operación diaria de cupos se expone en Calendario.",
		surfaces: [
			{
				label: "Alojamientos y habitaciones",
				href: routes.accommodations(),
				status: "canonical",
				owner: "Servicios",
				description:
					"Setup de catálogo; hoteles entregan habitaciones como contexto físico al inventario.",
			},
		],
	},
	{
		title: "Venta y condiciones de reserva",
		ownership: "commercial",
		status: "operational",
		intent:
			"Tarifas controla el contrato base y Multicalendario permite inspeccionarlo o completarlo en escala junto con las reglas de venta.",
		surfaces: [
			{
				label: "Tarifas",
				href: routes.ratePlansList(),
				status: "canonical",
				owner: "Venta",
				description:
					"Centro comercial donde cada tarifa administra cancelación, pago, no presentación y llegada/salida.",
			},
			{
				label: "Multicalendario",
				href: routes.ratesMultiCalendar(),
				status: "canonical",
				owner: "Venta",
				description:
					"Herramienta Pro para aplicar estadía mínima, cierres de llegada/salida, stop-sell, ventanas de reserva y reglas de vendibilidad en múltiples tarifas.",
			},
		],
	},
] as const

export const plannedEnterpriseModules = [
	"Gestión de ingresos",
	"Marketing",
	"Relación con huéspedes / CRM",
	"Oportunidades",
	"Operación de soporte",
	"Consola de observabilidad",
	"Administración RBAC",
] as const

export function getBackofficeRouteClassification(
	pathname: string
): BackofficeRouteClassification | null {
	const cleanPath = pathname.split("?")[0]?.replace(/\/$/, "") || "/"
	for (const classification of backofficeRouteClassifications) {
		if (patternToRegExp(classification.pattern).test(cleanPath)) return classification
	}
	return null
}

export function getEnterpriseNavigationSection(
	pathname: string
): EnterpriseNavigationSection | null {
	const cleanPath = pathname.split("?")[0]?.replace(/\/$/, "") || "/"
	return (
		enterpriseNavigation.find((section) =>
			section.items.some((item) => {
				const href = item.href.replace(/\/$/, "") || "/"
				return cleanPath === href || cleanPath.startsWith(`${href}/`)
			})
		) ?? null
	)
}

export function getOperationalContextMetadata(
	context: OperationalContext | null | undefined
): OperationalContextMetadata {
	if (!context) return { label: "Workspace", description: "Enterprise backoffice surface." }
	return operationalContextMetadata[context]
}

export function getGovernanceStatusMetadata(
	status: GovernanceStatus | null | undefined
): GovernanceStatusMetadata {
	if (!status) {
		return {
			label: "Workspace",
			description: "Estado de gobernanza no disponible para esta superficie.",
			tone: "slate",
		}
	}
	return governanceStatusMetadata[status]
}
