import { createHash } from "node:crypto"
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs"
import { resolve, join } from "node:path"
import { fileURLToPath } from "node:url"
import { parse } from "dotenv"

export const fingerprint = (kind, value) =>
	`${kind}_${createHash("sha256").update(value).digest("hex").slice(0, 20)}`
function resourceUrl(value) {
	try {
		return new URL(value)
	} catch {
		throw Error("Invalid resource URL; configuration value withheld")
	}
}
export function postgresResource(value) {
	const u = resourceUrl(value)
	if (!["postgres:", "postgresql:"].includes(u.protocol)) throw Error("Invalid PostgreSQL resource")
	const direct = u.hostname.match(/^db\.([a-z0-9-]+)\.supabase\.co$/i)
	const pooler = u.hostname.endsWith(".pooler.supabase.com")
		? decodeURIComponent(u.username).match(/\.([a-z0-9-]+)$/i)
		: null
	const project = direct?.[1] ?? pooler?.[1]
	return {
		resource: fingerprint(
			"pgres",
			project
				? `supabase:${project.toLowerCase()}:${u.pathname}`
				: `${u.hostname.toLowerCase()}:${u.port || "5432"}:${u.pathname}`
		),
		project: project ? fingerprint("project", project.toLowerCase()) : null,
		local: ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname),
	}
}
function originResource(kind, value) {
	const u = resourceUrl(value)
	return fingerprint(kind, u.origin.toLowerCase())
}
export function resources(env) {
	const db = env.SUPABASE_DB_POOLER_URL || env.DATABASE_URL
	const auth = env.SUPABASE_URL
	const authRef = auth
		? resourceUrl(auth).hostname.match(/^([a-z0-9-]+)\.supabase\.co$/i)?.[1]
		: null
	const result = {
		database: db ? postgresResource(db) : null,
		directDatabase: env.DIRECT_URL ? postgresResource(env.DIRECT_URL) : null,
		auth: auth
			? {
					resource: originResource("auth", auth),
					project: authRef ? fingerprint("project", authRef.toLowerCase()) : null,
				}
			: null,
		images:
			env.R2_ACCOUNT_ID && env.R2_BUCKET_NAME
				? fingerprint("bucket", `${env.R2_ACCOUNT_ID}:${env.R2_BUCKET_NAME}`)
				: null,
		documents:
			env.R2_DOCUMENTS_ACCOUNT_ID && env.R2_DOCUMENTS_BUCKET_NAME
				? fingerprint("bucket", `${env.R2_DOCUMENTS_ACCOUNT_ID}:${env.R2_DOCUMENTS_BUCKET_NAME}`)
				: null,
		cache: env.UPSTASH_REDIS_REST_URL
			? originResource("cache", env.UPSTASH_REDIS_REST_URL)
			: env.REDIS_URL
				? originResource("cache", env.REDIS_URL)
				: null,
		app:
			env.SITE_URL || env.PUBLIC_SITE_URL || env.PUBLIC_BASE_URL
				? originResource("app", env.SITE_URL || env.PUBLIC_SITE_URL || env.PUBLIC_BASE_URL)
				: null,
	}
	if (env.FASTT_TEST_DATABASE_URL)
		result.testDatabase = postgresResource(env.FASTT_TEST_DATABASE_URL)
	return result
}
export function assessProfiles(profiles) {
	const findings = []
	for (const p of profiles) {
		const r = p.resources
		if (!p.declaredDataEnvironment)
			findings.push({ code: "data-environment-not-explicit", profile: p.id })
		if (r.database && r.directDatabase && r.database.resource !== r.directDatabase.resource)
			findings.push({ code: "runtime-direct-different-resource", profile: p.id })
		if (r.database?.project && r.auth?.project && r.database.project !== r.auth.project)
			findings.push({ code: "database-auth-project-mismatch", profile: p.id })
		if (r.images && r.images === r.documents)
			findings.push({ code: "image-document-bucket-shared", profile: p.id })
		if (
			r.testDatabase &&
			profiles.some(
				(other) =>
					other.resources.database?.resource === r.testDatabase.resource &&
					other.declaredDataEnvironment !== "test"
			)
		)
			findings.push({ code: "test-database-shared-with-runtime", profile: p.id })
	}
	for (let i = 0; i < profiles.length; i++)
		for (let j = i + 1; j < profiles.length; j++) {
			const a = profiles[i],
				b = profiles[j]
			for (const kind of ["database", "auth", "images", "documents", "cache"]) {
				const left = a.resources[kind]?.resource ?? a.resources[kind]
				const right = b.resources[kind]?.resource ?? b.resources[kind]
				if (left && left === right)
					findings.push({
						code: "resource-shared-between-configurations",
						profiles: [a.id, b.id],
						kind,
					})
			}
		}
	return findings
}
export function assertSafeRestoreTarget(attestation) {
	if (
		!attestation.name?.startsWith("fastt-phase2-restore-") ||
		!attestation.runId ||
		attestation.label !== attestation.runId ||
		attestation.networkMode !== "none" ||
		attestation.publishedPorts !== 0 ||
		!attestation.database?.startsWith("fastt_restore_") ||
		attestation.startedByThisRun !== true
	)
		throw Error("Restore target is not an owned, network-isolated disposable container")
	return true
}
export function restorationChecksumSql(schema, table, columns) {
	const ident = (value) => '"' + value.replaceAll('"', '""') + '"'
	const floating = columns.filter(
		(c) => c.schema === schema && c.name === table && ["real", "double precision"].includes(c.type)
	)
	// Compare floating-point bits, not platform-dependent JSON decimal rendering.
	const extras = floating.flatMap((c) => [
		"'" + c.column.replaceAll("'", "''") + "'",
		`encode(pg_catalog.${c.type === "real" ? "float4send" : "float8send"}(t.${ident(c.column)}),'hex')`,
	])
	const row = extras.length
		? `(to_jsonb(t) || jsonb_build_object(${extras.join(",")}))::text`
		: "row_to_json(t)::text"
	return `SELECT count(*)::text AS rows, md5(coalesce(string_agg(md5(${row}), '' ORDER BY md5(${row}) COLLATE "C"), '')) AS checksum FROM ${ident(schema)}.${ident(table)} t`
}
export function audit(root, envFiles) {
	const profiles = [],
		missing = []
	for (const file of envFiles) {
		const path = resolve(root, file)
		if (!path.startsWith(resolve(root) + "/")) throw Error("Configuration outside project")
		if (!existsSync(path)) {
			missing.push(file)
			continue
		}
		const env = parse(readFileSync(path))
		profiles.push({
			id: file,
			declaredDataEnvironment: env.FASTT_DATA_ENV || null,
			evidenceLevel: "configuration-only-not-deployed-runtime",
			resources: resources(env),
			flags: {
				hostingReadOnly: env.FASTT_HOSTING_EVALUATION_READ_ONLY === "true",
				localQaAuth: env.LOCAL_QA_AUTH_ENABLED === "true",
				localDocumentGateway: env.DOCUMENT_ANALYSIS_LOCAL_DEVELOPMENT === "true",
				testFingerprintDeclared: Boolean(env.FASTT_TEST_DATABASE_FINGERPRINT),
				productionFingerprintsDeclared: Boolean(env.FASTT_PRODUCTION_DATABASE_FINGERPRINTS),
			},
		})
	}
	return {
		version: 1,
		observedAt: new Date().toISOString(),
		profiles,
		missing,
		findings: assessProfiles(profiles),
		hostedRuntimeVerified: false,
		recoveryObjectivesAccepted: false,
		phaseTwoComplete: false,
		secretsIncluded: false,
	}
}
export function recoveryConnectionFailure(error) {
	const pending = [error],
		seen = new Set(),
		codes = new Set()
	while (pending.length && seen.size < 32) {
		const item = pending.shift()
		if (!item || typeof item !== "object" || seen.has(item)) continue
		seen.add(item)
		if (typeof item.code === "string") codes.add(item.code)
		pending.push(item.cause)
		if (Array.isArray(item.errors)) pending.push(...item.errors)
	}
	if (codes.has("EPERM") || codes.has("EACCES")) return "execution-access-denied"
	if (codes.has("ENOTFOUND") || codes.has("EAI_AGAIN")) return "dns-resolution-failed"
	if (codes.has("ETIMEDOUT") || codes.has("CONNECT_TIMEOUT")) return "connection-timeout"
	if (codes.has("ECONNREFUSED")) return "connection-refused"
	if (codes.has("28P01")) return "database-authentication-failed"
	return null
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const root = process.cwd(),
		target = resolve(
			root,
			process.argv[2] || "artifacts/beta-environments/configuration-audit.json"
		)
	if (!target.startsWith(join(root, "artifacts") + "/"))
		throw Error("Report must remain in artifacts")
	const report = audit(root, [
		".env",
		".env.test",
		".env.production",
		".vercel/.env.preview.local",
		".vercel/.env.production.local",
		".netlify/.env.production.local",
	])
	mkdirSync(resolve(target, ".."), { recursive: true })
	writeFileSync(target, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 })
	console.log(JSON.stringify(report, null, 2))
}
