import { listProviderCommercialLines } from "@/lib/verification/commercial-lines"
import {
	commercialAgreementStatus,
	readStandardAgreementSource,
} from "@/modules/financial/commercial-agreements"
import { commercialAgreementAccess } from "@/modules/financial/commercial-agreement-preparation"
import { db, desc, eq } from "@/shared/infrastructure/db/compat"
import { ProviderCommercialAgreement } from "@/shared/infrastructure/db/schema/tables"

export function adminAgreementPresentation(
	collectionModel: string,
	state: string,
	status?: string,
	standard = false
) {
	if (collectionModel !== "property_collect")
		return {
			label: "Cobro sin confirmar",
			next: "El proveedor debe confirmar cómo cobra al viajero.",
			action: "Consultar acuerdo",
			actionable: false,
		}
	if (status === "requested")
		return standard
			? {
					label: "Propuesta preparada",
					next: "El representante debe revisar la propuesta automática. Todavía no la aceptó.",
					action: "Consultar firmante",
					actionable: false,
				}
			: {
					label: "Propuesta solicitada",
					next: "Revisa y cierra la solicitud anterior sin condiciones para continuar con el autoservicio.",
					action: "Revisar solicitud anterior",
					actionable: true,
				}
	if (status === "offered")
		return {
			label: "Pendiente del representante",
			next: "El representante autorizado debe revisar y aceptar esta versión.",
			action: "Consultar propuesta",
			actionable: false,
		}
	const labels: Record<string, [string, string]> = {
		active: ["Acuerdo vigente", "La aceptación está registrada. No requiere otra aprobación."],
		not_started: [
			"Vigencia pendiente",
			"La aceptación está registrada; el acuerdo todavía no entra en vigencia.",
		],
		expired: ["Acuerdo vencido", "Terminó la vigencia del acuerdo aceptado."],
		review_required: [
			"Requiere revisión",
			"Cambió la identidad o la modalidad de cobro; debe revisarse el acuerdo.",
		],
	}
	if (status === "withdrawn" && !labels[state])
		return {
			label: "Propuesta retirada",
			next: "Esta versión ya no puede aceptarse.",
			action: "Consultar historial",
			actionable: false,
		}
	const [label, next] = labels[state] ?? [
		"Sin propuesta",
		"El representante puede consultar las condiciones comunes y preparar su propuesta cuando cumpla los requisitos.",
	]
	return {
		label,
		next,
		action: state === "review_required" ? "Revisar acuerdo" : "Consultar acuerdo",
		actionable: false,
	}
}

export async function loadAdminAgreementSurface(providerId: string) {
	if (!(await commercialAgreementAccess(providerId)).enabled) return null
	const lines = await listProviderCommercialLines(providerId)
	const tour = lines.find((line) => line.line === "tour")
	if (!tour) return null
	const [status, [latest]] = await Promise.all([
		commercialAgreementStatus(providerId),
		db
			.select({
				status: ProviderCommercialAgreement.status,
				termsJson: ProviderCommercialAgreement.termsJson,
			})
			.from(ProviderCommercialAgreement)
			.where(eq(ProviderCommercialAgreement.providerId, providerId))
			.orderBy(desc(ProviderCommercialAgreement.version))
			.limit(1),
	])
	return {
		providerId,
		collectionModel: tour.collectionModel,
		...adminAgreementPresentation(
			tour.collectionModel,
			status.state,
			latest?.status ?? status.agreement?.status,
			Boolean(readStandardAgreementSource(latest ?? status.agreement))
		),
	}
}
