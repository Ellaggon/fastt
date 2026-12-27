import { readdir, readFile, mkdir, writeFile } from "node:fs/promises"
import { dirname, resolve, relative } from "node:path"
import { pathToFileURL } from "node:url"

export function percentile(values, fraction) {
	if (!values.length) return ""
	const sorted = [...values].sort((a, b) => a - b)
	return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)]
}

export function routeForFile(file) {
	return "/" + file.replace(/\.astro$/, "").replace(/(^|\/)index$/, "")
		.replace(/\/$/, "")
}

export function summarize(routes, samples) {
	for (const sample of samples) {
		if (!sample || Object.keys(sample).some((key) =>
			!["route", "phase", "durationMs", "environment", "measuredAt", "cache", "hosting", "revision", "scenario"].includes(key)) ||
			!routes.includes(sample.route) || !["load", "save"].includes(sample.phase) ||
			!Number.isFinite(sample.durationMs) || sample.durationMs < 0 ||
			!["local-dev", "local-build", "preview", "production"].includes(sample.environment) ||
			!["hit", "miss", "stale", "none", "unknown"].includes(sample.cache) ||
			(sample.hosting !== undefined && !["local", "vercel", "netlify", "cloudflare"].includes(sample.hosting)) ||
			(sample.revision !== undefined && (typeof sample.revision !== "string" || !/^[a-f0-9]{7,40}$/.test(sample.revision))) ||
			(sample.scenario !== undefined && !["first-load", "repeat-load", "navigation"].includes(sample.scenario)) ||
			(sample.scenario !== undefined && sample.phase !== "load") ||
			!/^\d{4}-\d{2}-\d{2}T/.test(sample.measuredAt) ||
			!Number.isFinite(Date.parse(sample.measuredAt))) {
			throw new Error("Invalid sample: use route templates, measured durations and supported fields only")
		}
	}
	return routes.flatMap((route) => ["load", "save"].flatMap((phase) => {
		const matches = samples.filter((s) => s.route === route && s.phase === phase)
		const groupKey = (s) => [s.environment, s.cache, s.hosting ?? "", s.revision ?? "", s.scenario ?? ""].join("|")
		const groups = [...new Set(matches.map(groupKey))]
		if (!groups.length) return [[route, phase, "pending", "", "", 0, "", "", "", "", "", "", ""]]
		return groups.map((group) => {
			const [environment, cache, hosting, revision, scenario] = group.split("|")
			const rows = matches.filter((s) => groupKey(s) === group)
			const values = rows.map((s) => s.durationMs)
			const dates = rows.map((s) => s.measuredAt).sort()
			return [route, phase, "measured", environment, cache, rows.length,
				percentile(values, .5), percentile(values, .75), percentile(values, .95), dates.at(-1),
				hosting, revision, scenario]
		})
	}))
}

export function humanRegister(rows, comparison) {
	const measured = rows.filter((row) => row[2] === "measured")
	const pending = rows.filter((row) => row[2] === "pending")
	const seconds = (ms) => (Number(ms) / 1000).toFixed(2) + " s"
	return [
		"# Registro de rendimiento de Fastt",
		"",
		"Medianas observadas. Las revisiones, escenarios y estados de cache se mantienen separados.",
		"Una muestra no constituye una certificacion. Los fallos y tiempos del servidor se registran aparte.",
		"",
		...(comparison ? hostingComparisonRows(comparison) : []),
		"| Pagina | Accion | Hosting | Entorno | Revision | Escenario | Cache | Muestras | Mediana | Fecha UTC |",
		"| --- | --- | --- | --- | --- | --- | --- | ---: | ---: | --- |",
		...measured.map(([route, phase, , environment, cache, count, median, , , date, hosting, revision, scenario]) =>
			`| \`${route}\` | ${phase} | ${hosting || "Sin clasificar"} | ${environment} | ${revision || "—"} | ${scenario || "—"} | ${cache} | ${count} | ${seconds(median)} | ${date.slice(0, 10)} |`
		),
		"",
		"## Mediciones pendientes",
		"",
		...pending.map(([route, phase]) => `- \`${route}\`: ${phase} (sin muestra; comprobar si aplica).`),
		"",
	].join("\n")
}

function hostingComparisonRows(comparison) {
	const med = (values) => Array.isArray(values) && values.length && values.every(v => Number.isFinite(v) && v >= 0)
		? `${(percentile(values, .5) / 1000).toFixed(2)} s (n=${values.length})` : "Pendiente"
	const entries = Object.entries(comparison.results).map(([host, data]) => [host, comparison.sourceRevision, data])
	for (const followup of comparison.netlifyFollowups ?? []) entries.push(["netlify-branch", followup.revision, followup])
	const workers = comparison.cloudflareFollowups ?? []
	for (const followup of workers) entries.push(["Cloudflare Workers", followup.revision, followup])
	const cpu = (values) => Array.isArray(values) && values.length
		? `${percentile(values, .5)} ms (n=${values.length})` : "Pendiente"
	return [
		"## Comparativa de hosting: panel del proveedor",
		"",
		"Recargas en Brave; dos borradores. Local usa datos sinteticos y servidor de desarrollo.",
		"Las revisiones distintas son referencias historicas, no una comparacion estricta del mismo build.",
		"",
		"| Hosting | Revision | Resumen | Mis experiencias |",
		"| --- | --- | ---: | ---: |",
		...entries.map(([host, rev, data]) => `| ${host} | ${rev.slice(0, 8)} | ${med(data.summary)} | ${med(data.catalog)} |`),
		...(workers.length ? [] : ["| Cloudflare Workers | Pendiente | Pendiente | Pendiente |"]),
		"",
		...(workers.length ? [
			"CPU de Cloudflare (mediana de las recargas; no equivale a tiempo de navegador):",
			"",
			"| Despliegue | CPU Resumen | CPU Mis experiencias |",
			"| --- | ---: | ---: |",
			...workers.map(data => `| ${data.deployment.slice(0, 8)} | ${cpu(data.summaryCpuMs)} | ${cpu(data.catalogCpuMs)} |`),
			"",
			"El plan Free permite 10 ms de CPU por solicitud. Aunque las recargas respondan, superar ese valor no acredita estabilidad.",
		] : []),
		"",
		"Incidencias: consultar el archivo provider-hosting-comparison.json; no se contabilizan como recargas exitosas.",
		"",
		"## Todas las paginas",
		"",
	]
}

async function pages(root, dir = root) {
	const files = []
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		const path = resolve(dir, entry.name)
		if (entry.isDirectory()) files.push(...await pages(root, path))
		else if (entry.name.endsWith(".astro")) files.push(relative(root, path))
	}
	return files
}

async function main() {
	const input = process.argv[2]
	const output = resolve("artifacts/performance/page-performance.csv")
	const routes = [...new Set((await pages(resolve("src/pages"))).map(routeForFile))].sort()
	const samples = input ? JSON.parse(await readFile(input, "utf8")) : []
	if (!Array.isArray(samples)) throw new Error("Samples must be an array")
	const rows = summarize(routes, samples)
	const csv = [
		["route", "phase", "status", "environment", "cache", "samples", "p50_ms", "p75_ms", "p95_ms", "last_measured_at", "hosting", "revision", "scenario"],
		...rows,
	].map((row) => row.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(",")).join("\n") + "\n"
	await mkdir(dirname(output), { recursive: true })
	await writeFile(output, csv, { mode: 0o600 })
	const comparison = await readFile(resolve("artifacts/performance/provider-hosting-comparison.json"), "utf8")
		.then(JSON.parse, (error) => { if (error.code === "ENOENT") return null; throw error })
	await writeFile(resolve("artifacts/performance/page-performance.md"), humanRegister(rows, comparison), { mode: 0o600 })
	console.log(`Registered ${routes.length} Astro routes; ${samples.length} measured samples. ${output}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	await main()
}
