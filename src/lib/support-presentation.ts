export const supportErrorMessages: Record<string, string> = {
	triage_changed:
		"Otra persona actualizó esta solicitud. Revisa sus cambios antes de guardar de nuevo.",
	assigned_to_other_operator: "La solicitud ya tiene responsable. No se cambió su asignación.",
	booking_not_found:
		"No encontramos esa reserva en el negocio de esta solicitud. Revisa la referencia.",
	booking_already_linked:
		"La solicitud ya tiene una reserva vinculada. No se reemplazó el vínculo original.",
	invalid_triage_command: "Revisa la prioridad o la referencia de reserva.",
	invalid_revision: "Actualiza la solicitud antes de volver a guardar.",
	idempotency_conflict:
		"Este envío ya se usó con otros datos. Revisa el resultado antes de reintentar.",
}
export const supportReference = (id: string) => id.slice(0, 8).toUpperCase()
export const supportDate = (date: Date | string) =>
	new Intl.DateTimeFormat("es-BO", {
		timeZone: "America/La_Paz",
		dateStyle: "medium",
		timeStyle: "short",
	}).format(new Date(date))
