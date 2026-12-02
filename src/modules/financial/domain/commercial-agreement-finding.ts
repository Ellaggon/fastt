/** Provider-facing actions for the authoritative agreement state; never grants capabilities. */
export function commercialAgreementFinding(input: {
	state: string
	hasAgreement: boolean
	standard: boolean
}) {
	if (input.state === "active") return null
	if (input.state === "proposal_requested")
		return input.standard
			? {
					id: "agreement_proposal_ready",
					action: "Tu propuesta está preparada. Revisa las condiciones y confirma tu aceptación.",
				}
			: {
					id: "agreement_proposal_requested",
					action:
						"Fastt debe cerrar o revisar la solicitud anterior para continuar con el acuerdo estándar.",
				}
	if (input.state === "acceptance_required" && !input.hasAgreement)
		return {
			id: "agreement_proposal_required",
			action: "Revisa las condiciones comunes y prepara tu propuesta de Tours.",
		}
	const actions: Record<string, string> = {
		acceptance_required: "El representante autorizado debe revisar y aceptar esta propuesta.",
		not_started: "El acuerdo está aceptado, pero todavía no comienza su vigencia.",
		expired: "El acuerdo venció. Revisa las condiciones disponibles para continuar.",
		review_required:
			"La identidad del titular o la modalidad de cobro cambió. Solicita la revisión del acuerdo.",
		disabled: "Fastt debe revisar la disponibilidad del acuerdo comercial.",
	}
	return {
		id: `agreement_${input.state}`,
		action: actions[input.state] ?? "Revisa el estado del acuerdo comercial de Tours.",
	}
}
