import type { MiddlewareHandler } from "astro"
import { getWorkersRuntime } from "./lib/platform/workers-runtime"
import {
	isWorkersEvaluationIsolated,
	isWorkersRehearsalIsolated,
	isWorkersRehearsalRoute,
	workersRehearsalHost,
} from "@/lib/platform/workers-evaluation-isolation"
import {
	withWorkerEvaluationDatabase,
	withWorkerRequestDatabase,
} from "@/shared/infrastructure/db/client"
import {
	hostingEvaluationAccessResponse,
	hostingEvaluationResponse,
	isPrivateHostingEvaluation,
	isLightweightHostingEvaluation,
} from "@/lib/platform/hosting-evaluation"
import { requireProvider } from "@/lib/auth/requireProvider"
import { getOptionSession } from "@/lib/onboarding/tourOptionSession"
import { PreparationSessionError } from "@/lib/onboarding/preparationSessionContext"
import { optionWizardContext } from "@/lib/playbook/add-tour-option"
import { ensureAuthSessionForRequest } from "@/lib/auth/ensureAuthSession"
import { sanitizeReturnTo } from "@/lib/auth/returnTo"
import { buildWorkspaceRequestContext } from "@/lib/dashboard/workspaceRequestContext"
import { createRequestId } from "@/lib/observability/performanceLog"
import {
	currentRegion,
	runWithRequestContext,
	summarizeCacheEvents,
	type FasttRequestContext,
} from "@/lib/observability/requestContext"
import { buildEstadoServicioResponse } from "@/lib/platform/estadoServicioResponse"
import { isTransientDatabaseConnectivityError } from "@/shared/infrastructure/db/connectivity-error"

/**
 * Response.redirect() (and some platform Responses) expose immutable headers.
 * Rebuild a mutable Response so we can attach observability headers.
 */
function appendSetCookieHeaders(response: Response, cookies: string[]): Response {
	if (!cookies.length) return response
	try {
		for (const cookie of cookies) {
			response.headers.append("Set-Cookie", cookie)
		}
		return response
	} catch {
		const nextHeaders = new Headers(response.headers)
		for (const cookie of cookies) {
			nextHeaders.append("Set-Cookie", cookie)
		}
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers: nextHeaders,
		})
	}
}

function withObservabilityHeaders(response: Response, headers: Record<string, string>): Response {
	try {
		for (const [key, value] of Object.entries(headers)) {
			response.headers.set(key, value)
		}
		return response
	} catch {
		const nextHeaders = new Headers(response.headers)
		for (const [key, value] of Object.entries(headers)) {
			nextHeaders.set(key, value)
		}
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers: nextHeaders,
		})
	}
}

function appendServerTiming(response: Response, totalMs: number): void {
	const existing = response.headers.get("Server-Timing")
	const pageTotalMatch = existing?.match(/(?:^|,)\s*total;dur=([\d.]+)/)
	const pageDataMs = Number(pageTotalMatch?.[1] ?? 0)
	const renderMs = Math.max(0, totalMs - (Number.isFinite(pageDataMs) ? pageDataMs : 0))
	const metrics = [
		`request;dur=${totalMs.toFixed(1)};desc="whole server response"`,
		`render;dur=${renderMs.toFixed(1)};desc="response after page data"`,
	]
	response.headers.set("Server-Timing", [existing, ...metrics].filter(Boolean).join(", "))
}

const appRequest = async (...[context, next]: Parameters<MiddlewareHandler>): Promise<Response> => {
	const evaluationAccess = hostingEvaluationAccessResponse(context.request)
	if (evaluationAccess) return evaluationAccess
	const evaluationResponse = hostingEvaluationResponse(context.request)
	if (evaluationResponse) return evaluationResponse
	const requestContext: FasttRequestContext = {
		id: createRequestId(),
		startedAt: performance.now(),
		cacheEvents: [],
	}
	const traceWorkspace =
		["/dashboard", "/catalog/tours"].includes(context.url.pathname) &&
		isLightweightHostingEvaluation(context.request)
	const traceStage = (stage: string) => {
		if (traceWorkspace)
			console.info("[fastt] workspace middleware", {
				path: context.url.pathname,
				stage,
				elapsedMs: Math.round(performance.now() - requestContext.startedAt),
			})
	}
	let workspaceContextPromise: ReturnType<typeof buildWorkspaceRequestContext> | null = null
	context.locals.getWorkspaceContext = () => {
		workspaceContextPromise ??= buildWorkspaceRequestContext(context.request)
		return workspaceContextPromise
	}

	return runWithRequestContext(requestContext, async () => {
		try {
			traceStage("refresh:start")
			const refreshedAuthCookies = await ensureAuthSessionForRequest(context.request)
			traceStage("refresh:end")
			const optionContext = optionWizardContext(context.url)
			if (optionContext && !context.url.pathname.startsWith("/api/")) {
				try {
					const { providerId, user } = await requireProvider(context.request, {
						unauthorizedResponse: context.redirect(
							`/SignInPage?returnTo=${encodeURIComponent(context.url.pathname + context.url.search)}`
						),
					})
					const session = await getOptionSession(
						providerId,
						user.id,
						optionContext.sessionId,
						optionContext.productId
					)
					if (session.status !== "active")
						return context.redirect(`/product/${encodeURIComponent(session.productId!)}/departures`)
					if (
						(session.variantId &&
							optionContext.variantId &&
							session.variantId !== optionContext.variantId) ||
						(session.ratePlanId &&
							optionContext.ratePlanId &&
							session.ratePlanId !== optionContext.ratePlanId)
					)
						return new Response("La selección no corresponde a este recorrido.", { status: 409 })
					context.locals.optionPreparationSession = session
				} catch (error) {
					if (error instanceof Response) return error
					if (error instanceof PreparationSessionError)
						return new Response("Recorrido no encontrado. Vuelve a Opciones y horarios.", {
							status: error.status,
						})
					throw error
				}
			}
			traceStage("render:start")
			let response = appendSetCookieHeaders(await next(), refreshedAuthCookies ?? [])
			traceStage("render:headers")
			if (
				traceWorkspace &&
				response.body &&
				response.headers.get("Content-Type")?.includes("text/html")
			) {
				// Astro may still be running async layout reads after returning the headers.
				// Finish these small HTML responses inside the request context on Netlify.
				response = new Response(await response.arrayBuffer(), {
					status: response.status,
					statusText: response.statusText,
					headers: response.headers,
				})
			}
			traceStage("render:end")
			const totalMs = performance.now() - requestContext.startedAt
			const cache = summarizeCacheEvents(requestContext.cacheEvents)
			const observedResponse = withObservabilityHeaders(response, {
				"X-Fastt-Region": currentRegion(),
				"X-Fastt-Request-Id": requestContext.id,
				"X-Fastt-Cache": cache.state,
				"X-Fastt-Cache-Detail": cache.detail,
			})
			appendServerTiming(observedResponse, totalMs)
			if (isPrivateHostingEvaluation())
				observedResponse.headers.set("Cache-Control", "private, no-store")
			return observedResponse
		} catch (error) {
			if (!isTransientDatabaseConnectivityError(error)) throw error
			const url = new URL(context.request.url)
			if (url.pathname === "/estado-servicio") {
				const retryHref = sanitizeReturnTo(url.searchParams.get("next"), "/")
				return buildEstadoServicioResponse(retryHref)
			}
			console.error("[fastt] database connectivity", {
				requestId: requestContext.id,
				path: url.pathname,
				code: error instanceof Error ? error.message : String(error),
			})
			const nextPath = sanitizeReturnTo(`${url.pathname}${url.search}`, "/")
			return context.redirect(`/estado-servicio?next=${encodeURIComponent(nextPath)}`)
		}
	})
}

export const onRequest: MiddlewareHandler = async (context, next) => {
	const runtime = getWorkersRuntime()
	if (!runtime) return appRequest(context, next)
	const path = context.url.pathname
	const unavailable = () => new Response("Evaluation unavailable", { status: 503 })
	const connectionString = runtime.connectionString
	if (process.env.FASTT_WORKERS_PROFILE === "rehearsal") {
		if (
			!connectionString ||
			context.url.hostname !== workersRehearsalHost ||
			!isWorkersRehearsalIsolated(process.env, connectionString)
		)
			return unavailable()
		const access = hostingEvaluationAccessResponse(context.request)
		if (access) return access
		if (!isWorkersRehearsalRoute(context.request.method, path))
			return new Response("Not available in rehearsal", { status: 404 })
		if (path === "/") return context.redirect("/dashboard")
		if (path === "/admin") return context.redirect("/admin/providers/tour-alerts")
		return withWorkerRequestDatabase(connectionString, async () => {
			const response = await appRequest(context, next)
			return new Response(await response.arrayBuffer(), {
				status: response.status,
				statusText: response.statusText,
				headers: response.headers,
			})
		})
	}
	if (!connectionString || !isWorkersEvaluationIsolated(process.env, connectionString))
		return unavailable()
	const access = hostingEvaluationAccessResponse(context.request)
	if (access) return access
	const denied = hostingEvaluationResponse(context.request)
	if (denied) return denied
	if (path === "/") return context.redirect("/dashboard")
	if (["/SignInPage", "/api/auth/signin", "/api/auth/logout"].includes(path))
		return appRequest(context, next)
	if (!["/dashboard", "/catalog/tours"].includes(path))
		return new Response("Not available in evaluation", { status: 404 })
	return withWorkerEvaluationDatabase(connectionString, async () => {
		const response = await appRequest(context, next)
		// Finish SSR reads before releasing the read-only transaction.
		return new Response(await response.arrayBuffer(), {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers,
		})
	})
}
