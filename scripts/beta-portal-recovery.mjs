import {
	S3Client,
	CreateBucketCommand,
	PutObjectCommand,
	GetObjectCommand,
} from "@aws-sdk/client-s3"
import { randomBytes, randomUUID, createHash } from "node:crypto"
import {
	cpSync,
	readFileSync,
	writeFileSync,
	mkdirSync,
	symlinkSync,
	existsSync,
	openSync,
	closeSync,
} from "node:fs"
import { join } from "node:path"
import { createServer } from "node:net"
import { spawn } from "node:child_process"
import { parse } from "dotenv"

const image =
	"motoserver/moto@sha256:344e076f31ad1f5ff1ec4492f741e7d42911d1c7a1ef9b1590f56c340b968513"
const hash = (value) => createHash("sha256").update(value).digest("hex")
export function assertPortalRecoveryTargets({ dbUrl, gateway, storageEndpoint }) {
	for (const [value, protocols] of [
		[dbUrl, ["postgres:", "postgresql:"]],
		[gateway, ["http:"]],
		[storageEndpoint, ["http:"]],
	]) {
		const url = new URL(value)
		if (url.hostname !== "127.0.0.1" || !url.port || !protocols.includes(url.protocol))
			throw Error("Recovery portal requires explicit loopback resources")
	}
}
const databaseFingerprint = (value) => {
	const parsed = new URL(value)
	const identity = `${parsed.protocol}//${decodeURIComponent(parsed.username)}@${parsed.hostname.toLowerCase()}:${parsed.port || "default"}${parsed.pathname}`
	return "dbfp_" + hash(identity).slice(0, 20)
}
export async function preparePortalObjects(context) {
	const { docker, prefix, containers, root, pg } = context
	const documentId = randomUUID()
	const key = `provider-documents/${context.providerId}/${documentId}/original`
	const bytes = Buffer.from(
		readFileSync(join(root, "services/document-analysis/fixtures/synthetic.pdf.b64"), "utf8"),
		"base64"
	)
	async function storage(suffix) {
		const name = `${prefix}-s3-${suffix}`
		containers.push(name)
		await docker([
			"run",
			"-d",
			"--name",
			name,
			"--label",
			`fastt.recovery=${context.id}`,
			"--network",
			prefix,
			"--publish",
			"127.0.0.1::5000",
			"--memory",
			"384m",
			"--cpus",
			"1",
			image,
		])
		const port = (await docker(["port", name, "5000/tcp"])).split(":").at(-1)
		const endpoint = `http://127.0.0.1:${port}`
		await context.waitFor(async () => (await fetch(endpoint)).ok)
		const client = new S3Client({
			region: "auto",
			endpoint,
			forcePathStyle: true,
			credentials: { accessKeyId: "synthetic-document-key", secretAccessKey: context.objectSecret },
		})
		await client.send(new CreateBucketCommand({ Bucket: "recovery-documents" }))
		return { name, endpoint, client }
	}
	const source = await storage("source")
	await source.client.send(
		new PutObjectCommand({
			Bucket: "recovery-documents",
			Key: key,
			Body: bytes,
			ContentType: "application/pdf",
		})
	)
	const snapshot = Buffer.from(
		await (
			await source.client.send(new GetObjectCommand({ Bucket: "recovery-documents", Key: key }))
		).Body.transformToByteArray()
	)
	if (!snapshot.equals(bytes)) throw Error("Synthetic object snapshot differs")
	// Inspection values are explicitly synthetic fixtures, not a new malware certification.
	await pg(
		prefix + "-source",
		`
		INSERT INTO public."ProviderDocument" (id,"providerId",type,"fileUrl","metadataJson") VALUES ('${documentId}','${context.providerId}','identity','r2-documents:${key}','{"syntheticRecoveryFixture":true}');
		INSERT INTO public."ProviderDocumentInspection" (id,"documentId","providerId","processingState","structuralStatus","malwareStatus","tamperStatus","sha256","byteSize","detectedMimeType")
		VALUES ('${randomUUID()}','${documentId}','${context.providerId}','completed','valid','clean','clear','${hash(bytes)}',${bytes.length},'application/pdf');
	`
	)
	return {
		sourceName: source.name,
		documentId,
		bytesHash: hash(bytes),
		async restore() {
			const target = await storage("restored")
			await target.client.send(
				new PutObjectCommand({
					Bucket: "recovery-documents",
					Key: key,
					Body: snapshot,
					ContentType: "application/pdf",
				})
			)
			const recovered = Buffer.from(
				await (
					await target.client.send(new GetObjectCommand({ Bucket: "recovery-documents", Key: key }))
				).Body.transformToByteArray()
			)
			if (hash(recovered) !== hash(bytes)) throw Error("Restored object differs")
			return {
				endpoint: target.endpoint,
				documentId,
				bytesHash: hash(bytes),
				objectSecret: context.objectSecret,
			}
		},
	}
}

export async function startRestoredPortal(context) {
	const { root, privateDir, dbUrl, gateway, anonKey, storage, users, password, report } = context
	assertPortalRecoveryTargets({ dbUrl, gateway, storageEndpoint: storage.endpoint })
	const snapshot = join(privateDir, "portal-source")
	mkdirSync(snapshot, { mode: 0o700 })
	for (const folder of ["src", "public"])
		cpSync(join(root, folder), join(snapshot, folder), { recursive: true })
	for (const file of ["package.json", "tsconfig.json", "astro.config.mjs", "tailwind.config.mjs"])
		if (existsSync(join(root, file))) cpSync(join(root, file), join(snapshot, file))
	mkdirSync(join(snapshot, "scripts"))
	for (const file of [
		"vercel-preview-isolation.mjs",
		"netlify-evaluation-isolation.mjs",
		"beta-environment-audit.mjs",
	])
		cpSync(join(root, "scripts", file), join(snapshot, "scripts", file))
	symlinkSync(join(root, "node_modules"), join(snapshot, "node_modules"), "dir")
	const port = await new Promise((resolve, reject) => {
		const server = createServer()
		server.once("error", reject)
		server.listen(0, "127.0.0.1", () => {
			const port = server.address().port
			server.close(() => resolve(port))
		})
	})
	const url = `http://127.0.0.1:${port}`
	const fingerprint = databaseFingerprint(dbUrl)
	// Only fingerprints leave this bootstrap scope; operational values never enter the child.
	const operational = parse(readFileSync(join(root, ".env")))
	const prohibited = [
		...new Set(
			[operational.DIRECT_URL, operational.DATABASE_URL, operational.SUPABASE_DB_POOLER_URL]
				.filter(Boolean)
				.map(databaseFingerprint)
		),
	]
	if (!prohibited.length || prohibited.includes(fingerprint))
		throw Error("Recovery database isolation not established")
	const env = {
		PATH: process.env.PATH,
		HOME: privateDir,
		TMPDIR: process.env.TMPDIR || "/tmp",
		NODE_ENV: "development",
		FASTT_DATA_ENV: "test",
		FASTT_TEST_DATABASE_URL: dbUrl,
		FASTT_TEST_DIRECT_URL: dbUrl,
		FASTT_TEST_DATABASE_FINGERPRINT: fingerprint,
		FASTT_PRODUCTION_DATABASE_FINGERPRINTS: prohibited.join(","),
		SUPABASE_URL: gateway,
		SUPABASE_ANON_KEY: anonKey,
		LOCAL_QA_AUTH_ENABLED: "false",
		FASTT_INTERNAL_AUTH_ALLOWLIST_FALLBACK: "false",
		FASTT_TEST_S3_ENDPOINT: storage.endpoint,
		R2_ACCOUNT_ID: "synthetic-images",
		R2_BUCKET_NAME: "recovery-images",
		R2_ACCESS_KEY_ID: "synthetic-image-key",
		R2_SECRET_ACCESS_KEY: randomBytes(24).toString("hex"),
		R2_DOCUMENTS_ACCOUNT_ID: "synthetic-documents",
		R2_DOCUMENTS_BUCKET_NAME: "recovery-documents",
		R2_DOCUMENTS_ACCESS_KEY_ID: "synthetic-document-key",
		R2_DOCUMENTS_SECRET_ACCESS_KEY: storage.objectSecret,
		EMAIL_PROVIDER: "log",
		FASTT_DOCUMENT_PIPELINE_ENABLED: "false",
		ASTRO_TELEMETRY_DISABLED: "1",
	}
	const fd = openSync(join(privateDir, "portal.log"), "a", 0o600)
	const child = spawn(
		process.execPath,
		[
			join(root, "node_modules/astro/bin/astro.mjs"),
			"dev",
			"--host",
			"127.0.0.1",
			"--port",
			String(port),
		],
		{ cwd: snapshot, env, stdio: ["ignore", fd, fd] }
	)
	closeSync(fd)
	context.onChild(child)
	await context.waitFor(async () => {
		if (child.exitCode !== null) throw Error("Portal exited")
		return (await fetch(url + "/SignInPage")).ok
	})
	async function login(role) {
		const user = users.find((u) => u.role === role)
		const destination = role === "provider" ? "/dashboard" : "/admin"
		const result = await fetch(url + "/api/auth/signin", {
			method: "POST",
			body: new URLSearchParams({ email: user.email, password, returnTo: destination }),
			redirect: "manual",
			headers: { Origin: url },
		})
		if (result.status !== 302 || result.headers.get("location") !== destination)
			throw Error("Portal sign-in failed")
		const cookies = result.headers.getSetCookie()
		if (!cookies.some((c) => c.startsWith("sb-access-token=")))
			throw Error("Portal cookies missing")
		return { cookies, destination, header: cookies.map((c) => c.split(";")[0]).join("; ") }
	}
	const provider = await login("provider"),
		admin = await login("administrator")
	const checks = {}
	async function page(path, session, expected, needle, label) {
		const response = await fetch(url + path, {
			headers: session ? { cookie: session.header } : {},
			redirect: "manual",
		})
		const html = await response.text()
		if (response.status !== expected || (needle && !html.includes(needle)))
			throw Error("Portal page verification failed: " + label)
		checks[label] = true
	}
	await page(
		"/dashboard",
		provider,
		200,
		"Proveedor sintetico de recuperacion",
		"providerDashboard"
	)
	if (context.tourBookingId) {
		const tripPath = `/trips/${context.tourBookingId}`
		await page(tripPath, provider, 200, "tripCancelOpen", "guestCancellationPage")
		report.portalChecks = checks
		report.portalUrl = url
		report.portalRuntime = "astro-development-ssr-current-source-snapshot"
		report.sourceEnvironmentFilesCopied = false
		return { url, login, tripPath }
	}
	await page("/admin", admin, 200, "Estado operacional", "adminDashboard")
	await page("/admin", provider, 403, null, "providerDeniedAdmin")
	await page("/dashboard", null, 302, null, "anonymousDashboardDenied")
	const previewPath = "/api/provider/settings/documents/preview?documentId=" + storage.documentId
	const preview = await fetch(url + previewPath, {
		headers: { cookie: provider.header },
		redirect: "manual",
	})
	if (preview.status !== 303) throw Error("Restored document preview failed")
	const target = new URL(preview.headers.get("location"))
	if (target.origin !== storage.endpoint) throw Error("Non-local document destination denied")
	const content = await fetch(target)
	if (!content.ok || hash(Buffer.from(await content.arrayBuffer())) !== storage.bytesHash)
		throw Error("Portal document bytes differ")
	checks.documentBytesRestored = true
	await page(previewPath, null, 401, null, "anonymousDocumentDenied")
	await page(previewPath, admin, 403, null, "unlinkedAdminDocumentDenied")
	report.portalChecks = checks
	report.portalUrl = url
	report.documentPreviewPath = previewPath
	report.portalRuntime = "astro-development-ssr-current-source-snapshot"
	report.sourceEnvironmentFilesCopied = false
	report.cachedDependenciesUsed = true
	report.dependencyLockSha256 = hash(readFileSync(join(root, "pnpm-lock.yaml")))
	report.objectInspectionFixturesOnly = true
	report.objectStore = "local-moto-s3-emulator-not-cloudflare"
	return { url, login, previewPath }
}
