const messages: Record<string, string> = {
	representative_account_required: "La cuenta destinataria debe estar registrada en Fastt.",
	representative_access_unavailable: "El acceso no está disponible para esta cuenta o ha vencido.",
	invalid_representative_access: "Revisa el correo y la confirmación del acceso limitado.",
	template_revision_conflict: "La versión cambió. Actualiza la página antes de guardar.",
	template_version_conflict: "Ya existe una versión posterior. Vuelve al catálogo.",
	template_approvals_required: "Faltan aprobaciones de esta revisión exacta.",
	template_coverage_conflict: "Otra plantilla publicada cubre este mismo alcance y vigencia.",
	template_terms_incomplete: "Completa las condiciones y la vigencia antes de aprobar o publicar.",
	invalid_template: "Revisa los campos, sus límites y las fechas del borrador.",
	template_area_already_approved: "Esta área ya aprobó la revisión. Actualiza la página.",
	verified_signing_evidence_required:
		"El respaldo del firmante debe estar verificado, vigente y asociado al titular correcto.",
	signer_authorization_required: "Falta una autorización vigente para el firmante.",
	signer_evidence_changed: "El respaldo cambió desde la revisión. Solicita una nueva comprobación.",
	independent_signer_review_required: "El firmante no puede revisar sus propias facultades.",
	signer_authorization_expiry_invalid:
		"La autorización debe estar vigente y no superar el vencimiento del respaldo.",
	pending_proposal_requires_review: "Ya hay una propuesta pendiente que necesita revisión.",
	accepted_agreement_requires_review:
		"Ya existe un acuerdo aceptado. Cambiarlo requiere una revisión.",
	template_not_configured: "Todavía no hay condiciones estándar publicadas para este alcance.",
	template_conflict: "Hay más de una plantilla aplicable. Fastt debe revisar la cobertura.",
	cross_border_contract_requires_review: "La residencia fiscal necesita una revisión específica.",
	verified_identity_and_tax_required:
		"Completa las verificaciones del titular y los datos fiscales.",
	standard_template_obsolete:
		"La plantilla dejó de estar disponible. Solicita una propuesta actualizada.",
	identity_changed: "Cambió el titular o la modalidad de cobro. La propuesta necesita revisión.",
	proposal_obsolete:
		"La propuesta cambió. Actualiza la página para revisar las condiciones actuales.",
	authorized_signer_required: "Solo el firmante autorizado puede aceptar esta propuesta.",
	commercial_agreements_disabled:
		"Este proveedor aún no está incluido en el despliegue autorizado.",
	forbidden: "Tu cuenta no tiene permiso para realizar esta acción.",
}

export function standardAgreementFormPayload(form: HTMLFormElement) {
	const entries = Object.fromEntries(new FormData(form)) as Record<string, string>
	if (form.dataset.standardForm === "template") {
		const terms = Object.fromEntries(
			Object.entries(entries)
				.filter(([key, value]) => key.startsWith("terms.") && value !== "")
				.map(([key, value]) => [key.slice(6), value])
		)
		return {
			expectedRevision: Number(entries.expectedRevision),
			draft: {
				key: entries.key,
				version: Number(entries.version),
				label: entries.label,
				status: "draft",
				scope: {
					line: "tour",
					contractCountry: "BO",
					collectionModel: "property_collect",
					language: "es",
					holderTypes:
						entries.holderType === "both" ? ["persona_natural", "entidad"] : [entries.holderType],
				},
				terms,
			},
		}
	}
	const payload: Record<string, unknown> = { ...entries }
	for (const name of ["expectedRevision"])
		if (name in payload) payload[name] = Number(payload[name])
	for (const name of ["confirmed", "confirmedAuthority", "consent"]) {
		const field = form.elements.namedItem(name)
		if (field instanceof HTMLInputElement && field.type === "checkbox")
			payload[name] = field.checked
	}
	if (typeof payload.validUntil === "string")
		payload.validUntil = new Date(payload.validUntil).toISOString()
	const authority = form.elements.namedItem("authorizationId")
	if (authority instanceof HTMLSelectElement)
		payload.signerUserId = authority.selectedOptions[0]?.dataset.signer ?? ""
	return payload
}

export function bindStandardAgreementForms() {
	document.querySelectorAll<HTMLFormElement>("form[data-standard-form]").forEach((form) => {
		if (form.dataset.standardBound) return
		form.dataset.standardBound = "true"
		const feedback = form.querySelector<HTMLElement>("[data-standard-feedback]")!
		const resumeUrl = new URL(location.href)
		resumeUrl.searchParams.delete("notice")
		const resumePath = resumeUrl.pathname + resumeUrl.search
		const key = `standard-agreement:${resumePath}:${form.id}`
		function markDraftDirty() {
			if (form.dataset.standardForm !== "template") return
			document
				.querySelectorAll<HTMLButtonElement>('#template-governance button[type="submit"]')
				.forEach((button) => {
					button.disabled = true
				})
			const warning = document.querySelector<HTMLElement>("[data-unsaved-warning]")
			if (warning) warning.hidden = false
		}
		form.addEventListener("input", markDraftDirty)
		form.addEventListener("change", markDraftDirty)
		if (location.pathname.startsWith("/admin/")) {
			try {
				const stored = JSON.parse(sessionStorage.getItem(key) ?? "null") as Array<
					[string, string]
				> | null
				for (const [name, value] of stored ?? []) {
					const field = form.elements.namedItem(name)
					if (
						field instanceof HTMLInputElement &&
						field.type === "hidden" &&
						name !== "expectedRevision"
					)
						continue
					if (field instanceof HTMLInputElement && ["checkbox", "password"].includes(field.type))
						continue
					if (
						field instanceof HTMLInputElement ||
						field instanceof HTMLSelectElement ||
						field instanceof HTMLTextAreaElement
					) {
						if (field.value !== value) markDraftDirty()
						field.value = value
					}
				}
			} catch {
				/* Storage must not be required for a command. */
			}
		}
		let pending = false
		form.addEventListener("submit", async (event) => {
			event.preventDefault()
			if (pending || !form.reportValidity()) return
			pending = true
			const buttons = [...form.querySelectorAll<HTMLButtonElement>('button[type="submit"]')]
			const wasDisabled = buttons.map((button) => button.disabled)
			buttons.forEach((button) => {
				button.disabled = true
			})
			form.setAttribute("aria-busy", "true")
			feedback.textContent = "Guardando…"
			try {
				const response = await fetch(form.getAttribute("action")!, {
					method: form.dataset.method ?? "POST",
					credentials: "same-origin",
					headers: { "Content-Type": "application/json", "Accept": "application/json" },
					body: JSON.stringify(standardAgreementFormPayload(form)),
				})
				const body = await response.json().catch(() => ({}))
				if (response.status === 401 && body.error === "reauthentication_required") {
					if (location.pathname.startsWith("/admin/"))
						try {
							sessionStorage.setItem(key, JSON.stringify([...new FormData(form).entries()]))
						} catch {
							/* Optional draft storage. */
						}
					form.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((field) => {
						field.checked = false
					})
					const link = document.createElement("a")
					link.href = `/auth/mfa?returnTo=${encodeURIComponent(resumePath)}`
					link.textContent = "Confirmar sesión"
					link.className = "font-semibold underline"
					feedback.replaceChildren(
						document.createTextNode("Confirma tu identidad antes de continuar. "),
						link
					)
					return
				}
				if (!response.ok || !body.ok) {
					feedback.textContent =
						messages[body.error] ?? "No se pudo completar. Revisa los datos e inténtalo de nuevo."
					return
				}
				try {
					sessionStorage.removeItem(key)
				} catch {
					/* Optional storage. */
				}
				feedback.textContent = form.dataset.success ?? "Cambio guardado."
				const destination = new URL(body.redirectTo ?? location.href, location.href)
				if (!body.redirectTo) destination.searchParams.set("notice", form.dataset.notice ?? "saved")
				if (destination.origin === location.origin) location.assign(destination.href)
			} catch {
				feedback.textContent = "No se pudo conectar. Tus datos siguen aquí."
			} finally {
				pending = false
				form.removeAttribute("aria-busy")
				buttons.forEach((button, index) => {
					button.disabled = wasDisabled[index]
				})
			}
		})
	})
}
