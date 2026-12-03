import { experimental_AstroContainer as AstroContainer } from "astro/container"
import { describe, expect, it } from "vitest"
import Progress from "@/components/tours/TourPreparationProgress.astro"
import Review from "@/components/tours/TourReviewStatus.astro"
import { tourDiagnosticFixture as fixture } from "../test-support/tour-diagnostic-fixture"
import { projectTourPublishingStages } from "@/lib/playbook/tour-publishing-stages"
import { projectAuthorizationDecisions } from "@/lib/tours/tourPublicationDecisions"

const pending = {
	state: "pending",
	reason: { code: "activation_required", message: "Activa la oferta" },
	responsible: "provider",
	action: { label: "Activar", href: "/product/tour/preview" },
} as const
const reviewHref = "/product/tour/preview?variantId=option&ratePlanId=rate"

describe("tour preparation and review rendered contract", () => {
	it("folds successful authorizations without links or duplicate document management", async () => {
		const diagnosis = fixture()
		diagnosis.publicationDecisions = ["admission", "verification", "agreement"].map((id) => ({
			id: id as "admission" | "verification" | "agreement",
			label: id,
			status: "Verificado",
			tone: "success" as const,
			message: "Comprobado",
			actions: [{ label: "Editar", href: "/provider/settings/verification" }],
		}))
		const html = await (
			await AstroContainer.create()
		).renderToString(Review, {
			props: { diagnosis, reviewHref, published: false },
		})
		expect(html).toContain("Comprobaciones satisfactorias (13)")
		expect(html).not.toContain('href="/provider/settings/verification')
		expect(html).not.toContain("Resolver pendiente")
		expect(html).not.toMatch(/<details[^>]*open/)
		expect(html).not.toContain("<form")
	})
	it("distinguishes a Fastt wait from an unknown read with a retry", async () => {
		const diagnosis = fixture()
		diagnosis.publicationDecisions = [
			{
				id: "verification",
				label: "Verificación y respaldos",
				status: "En revisión",
				tone: "neutral",
				message: "Fastt revisa los respaldos.",
				actions: [],
			},
		]
		const container = await AstroContainer.create()
		const waiting = await container.renderToString(Review, {
			props: { diagnosis, reviewHref, published: false },
		})
		expect(waiting).toContain("Esperar revisión de Fastt")
		expect(waiting).not.toContain("Resolver pendiente")
		expect(waiting).not.toContain("Reintentar comprobación")
		diagnosis.publicationDecisions[0].status = "No se pudo comprobar"
		const unknown = await container.renderToString(Review, {
			props: { diagnosis, reviewHref, published: false },
		})
		expect(unknown).toContain("Reintentar comprobación")
		expect(unknown).not.toContain("Esperar revisión de Fastt")
	})
	it("preserves publication context when resolving a business requirement", async () => {
		const diagnosis = fixture()
		diagnosis.publicationDecisions = [
			{
				id: "verification",
				label: "Verificación",
				status: "Requiere información",
				tone: "warning",
				message: "Falta información del negocio.",
				actions: [{ label: "Ver negocio", href: "/provider/settings/verification?line=tour" }],
			},
		]
		const html = await (
			await AstroContainer.create()
		).renderToString(Review, { props: { diagnosis, reviewHref, published: false } })
		expect(html).toContain("Resolver pendiente")
		expect(html).toContain(encodeURIComponent(reviewHref))
	})
	it("renders four independent decisions without enabling activation from their badges", async () => {
		const diagnosis = fixture()
		diagnosis.publicationDecisions = projectAuthorizationDecisions({
			productId: "tour",
			policy: null,
			verification: null,
			agreement: { state: "acceptance_required", hasProposal: true },
		})
		const container = await AstroContainer.create()
		const html = await container.renderToString(Review, {
			props: { diagnosis, reviewHref, published: false },
		})
		expect(html.match(/data-publication-decision=/g)).toHaveLength(4)
		for (const label of ["Modalidad y territorio", "Verificación y respaldos", "Acuerdo comercial"])
			expect(html).toContain(label)
		expect(html).toContain("Revisar propuesta")
		expect(html).toContain(encodeURIComponent(reviewHref))
		expect(html).not.toContain("/admin/")
	})
	it("renders Fastt policy gaps as notices instead of circular completion links", async () => {
		const diagnosis = fixture()
		diagnosis.requirements.experience_authorization.result = {
			state: "blocked",
			reason: {
				code: "policy_context_unsupported_holder",
				message: "Fastt debe definir las políticas.",
			},
			responsible: "fastt",
			action: { label: "Consultar evaluación", href: "/product/tour#experience-requirements" },
		}
		const container = await AstroContainer.create()
		const html = await container.renderToString(Review, {
			props: { diagnosis, reviewHref, published: false },
		})
		expect(html).toContain("No se pudo comprobar")
		expect(html).toContain("No necesitas enviar documentos adicionales")
		expect(html.match(/data-publication-decision=/g)).toHaveLength(4)
		expect(html).not.toContain('aria-label="Completar: Habilitación de la experiencia"')
		expect(html).not.toMatch(/<a[^>]*data-tour-publication-task=/)
	})
	it("renders nine stable stages with current location independent from readiness", async () => {
		const diagnosis = fixture()
		diagnosis.requirements.photos.result = {
			...pending,
			state: "not_evaluable",
			reason: { code: "read_failed", message: "Consulta fallida" },
		}
		const container = await AstroContainer.create()
		const html = await container.renderToString(Progress, {
			props: {
				stages: projectTourPublishingStages(diagnosis),
				activeStageId: "photos",
				stagePosition: 3,
				stageTotal: 9,
			},
		})
		expect(html).toContain("Etapa 3 de 9")
		const withProduct = await container.renderToString(Progress, {
			props: {
				stages: projectTourPublishingStages(diagnosis),
				activeStageId: "photos",
				stagePosition: 1,
				stageTotal: 9,
				productName: "Paseo por el parque",
			},
		})
		expect(withProduct).toContain("Paseo por el parque - Etapa 1 de 9")
		expect(html.match(/data-tour-stage-id=/g)).toHaveLength(5)
		expect(html).toContain('aria-current="step"')
		expect(html).toContain("Etapa actual")
		expect(html).toContain("No se pudo comprobar")
		expect(html).not.toContain("Revisar y publicar")
		expect(html).not.toContain("90%")
		expect(html).not.toContain("<progress")
		expect(html).toContain("data-tour-stage-rail-viewport")
		expect(html).toContain("data-tour-stage-rail")
		expect(html).toContain("overflow-x-auto")
		expect(html).not.toContain("lg:grid-cols-3")
	})
	it("shows only pending tasks and folds completed requirements without stages", async () => {
		const diagnosis = fixture()
		diagnosis.requirements.photos.result = {
			...pending,
			reason: { code: "photos_missing", message: "Agrega cinco fotos" },
			action: { label: "Fotos", href: "/product/tour/images?step=photos" },
		}
		const container = await AstroContainer.create()
		const html = await container.renderToString(Review, {
			props: { diagnosis, reviewHref, published: false },
		})
		expect(html).toContain("data-tour-publication-tasks")
		expect(html).toContain('aria-label="Resolver pendiente: Fotos"')
		expect(html).toContain("Comprobaciones satisfactorias (9)")
		expect(html).not.toContain("Ver etapas")
		expect(html).not.toMatch(/<details[^>]*open/)
		expect(html).toContain("tourFlowVersion=2")
		expect(html).toContain("returnTo=")
		expect(html).not.toMatch(/<button[^>]*data-tour-review-activate/)
	})
	it("offers explicit activation after preparation, separately from publication", async () => {
		const diagnosis = fixture()
		diagnosis.requirements.option_activation.result = pending
		diagnosis.requirements.rate_activation.result = pending
		const container = await AstroContainer.create()
		const html = await container.renderToString(Review, {
			props: { diagnosis, reviewHref, published: false },
		})
		expect(html).toContain("Activar oferta")
		expect(html).toContain('data-variant-id="option"')
		expect(html).toContain('data-rate-plan-id="rate"')
		diagnosis.requirements.provider_authorization.result = {
			...pending,
			state: "blocked",
			responsible: "fastt",
			reason: { code: "in_review", message: "Revisión pendiente" },
		}
		const blocked = await container.renderToString(Review, {
			props: { diagnosis, reviewHref, published: false },
		})
		expect(blocked).not.toMatch(/<button[^>]*data-tour-review-activate/)
		expect(blocked).toContain("No se pudo comprobar")
	})
	it("does not imply that private requests or publication are enabled by inventory exemption", async () => {
		const diagnosis = fixture()
		if (diagnosis.context.selection.state === "resolved")
			diagnosis.context.selection.bookingMode = "private"
		diagnosis.requirements.current_availability.result = {
			state: "not_applicable",
			reason: { code: "private_mode", message: "No usa cupos compartidos" },
			applicabilityReference: "private_request_contract",
		}
		const container = await AstroContainer.create()
		const html = await container.renderToString(Review, {
			props: { diagnosis, reviewHref, published: false },
		})
		expect(html).not.toContain("Disponibilidad actual")
		expect(html).not.toContain("Oferta publicada")
		expect(html).not.toContain("Solicitudes privadas habilitadas")
	})
})

it("marks a grouped stage pending without surfacing requirement copy in stage boxes", async () => {
	const diagnosis = fixture()
	diagnosis.requirements.activities.result = {
		...pending,
		reason: {
			code: "categories_missing",
			message: "Selecciona al menos una categoría de búsqueda.",
		},
		action: { label: "Elegir categorías", href: "/product/tour/categories?step=categories" },
	}
	const container = await AstroContainer.create()
	const progress = await container.renderToString(Progress, {
		props: { stages: projectTourPublishingStages(diagnosis) },
	})
	expect(progress).toContain('data-tour-stage-id="presentation" data-tour-stage-state="pending"')
	expect(progress).not.toContain("Selecciona al menos una categoría de búsqueda.")
	const review = await container.renderToString(Review, {
		props: { diagnosis, reviewHref, published: false },
	})
	expect(review).toContain("data-tour-publication-tasks")
	expect(review).toContain('aria-label="Resolver pendiente: Presentación"')
	expect(review).not.toContain("Categorías de búsqueda")
	expect(review).toContain("/product/tour/presentation?")
	expect(review).toContain("Comprobaciones satisfactorias (9)")
	expect(review).toContain("Presentación")
})
