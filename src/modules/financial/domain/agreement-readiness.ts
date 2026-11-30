import type { TemplateSelection } from "./commercial-agreement-template"

export type AgreementReadiness = {
	code: string
	title: string
	detail: string
	owner: "provider" | "fastt" | "none"
	canPrepare: boolean
	action?: { label: string; href: string }
}

export function agreementReadiness(input: {
	enabled: boolean
	readFailed?: boolean
	current?: { status: string; standard: boolean } | null
	validity?: string
	collectionModel: string
	verified?: boolean
	crossBorder?: boolean
	selection?: TemplateSelection["status"]
	hasSigner?: boolean
}): AgreementReadiness {
	const result = (
		code: string,
		title: string,
		detail: string,
		owner: AgreementReadiness["owner"],
		action?: AgreementReadiness["action"]
	): AgreementReadiness => ({ code, title, detail, owner, action, canPrepare: code === "ready" })
	if (input.readFailed)
		return result(
			"read_failed",
			"No se pudo comprobar el acuerdo",
			"Vuelve a cargar la página. No se ha cambiado ninguna condición ni aceptación.",
			"fastt"
		)
	if (input.current?.status === "accepted") {
		if (input.validity === "active")
			return result(
				"active",
				"Acuerdo vigente",
				"La aceptación está registrada. Los requisitos de cada experiencia se evalúan por separado.",
				"none"
			)
		if (input.validity === "not_started")
			return result(
				"not_started",
				"Aceptado · vigencia pendiente",
				"La aceptación está registrada, pero todavía no comienza su vigencia.",
				"none"
			)
		return result(
			"review_required",
			input.validity === "expired" ? "Acuerdo vencido" : "Acuerdo pendiente de comprobación",
			"La aceptación anterior se conserva. Fastt debe revisar la continuidad antes de ofrecer otra versión.",
			"fastt"
		)
	}
	if (input.current && !input.current.standard) {
		if (input.current.status === "offered")
			return result(
				"legacy_offered",
				"Propuesta anterior disponible",
				"Revisa las condiciones emitidas. No se reemplazarán automáticamente por una plantilla estándar.",
				"provider"
			)
		return result(
			"legacy_requested",
			"Solicitud anterior pendiente de Fastt",
			"Tu solicitud sigue registrada. Fastt debe resolver su transición al acuerdo estándar; no necesitas crear otra ni volver a subir documentos.",
			"fastt"
		)
	}
	if (!input.enabled)
		return result(
			"disabled",
			"Autoservicio todavía no disponible",
			"Fastt aún no ha habilitado este recorrido para tu negocio. Esto no significa que falten documentos ni que el catálogo esté vacío.",
			"fastt"
		)
	if (input.current?.status === "offered")
		return result(
			"offered",
			"Revisa y acepta esta versión",
			"La propuesta está disponible. Solo el firmante acreditado puede aceptarla, con consentimiento explícito y verificación de identidad.",
			"provider"
		)
	if (input.current?.status === "requested")
		return result(
			"prepared",
			"Condiciones preparadas para revisar",
			"Ya hay una propuesta estándar individual. Revisarla no implica aceptarla ni generar otra.",
			"provider"
		)
	if (input.collectionModel !== "property_collect")
		return result(
			"collection_required",
			"Falta definir quién cobra",
			"Declara la modalidad de cobro en esta página antes de preparar el acuerdo.",
			"provider"
		)
	if (!input.verified)
		return result(
			"verification_required",
			"Completa las verificaciones del titular",
			"Revisa identidad, negocio y datos fiscales. No hace falta volver a subir respaldos que continúan vigentes.",
			"provider",
			{ label: "Revisar verificaciones", href: "/provider/settings/verification" }
		)
	if (input.crossBorder)
		return result(
			"cross_border",
			"Residencia fiscal por revisar",
			"Fastt debe revisar el país del titular y su residencia fiscal antes de preparar las condiciones.",
			"fastt"
		)
	if (input.selection !== "selected")
		return result(
			input.selection === "not_configured" ? "template_missing" : "template_conflict",
			input.selection === "not_configured"
				? "Condiciones estándar aún no disponibles"
				: "Cobertura comercial por revisar",
			"Fastt debe completar la configuración común para este alcance. No tienes que redactar condiciones ni abrir una solicitud por cada experiencia.",
			"fastt"
		)
	if (!input.hasSigner)
		return result(
			"signer_required",
			"Falta acreditar quién puede aceptar",
			"Fastt debe vincular al firmante con los respaldos ya revisados. El acceso a la cuenta no acredita esas facultades por sí solo.",
			"fastt"
		)
	return result(
		"ready",
		"Puedes preparar tus condiciones",
		"Se encontró una plantilla aplicable y un firmante acreditado. Preparar la propuesta no acepta el acuerdo.",
		"provider"
	)
}
