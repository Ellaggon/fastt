import {
	readFileSync,
	readdirSync,
	existsSync,
	mkdtempSync,
	writeFileSync,
	lstatSync,
} from "node:fs"
import { join, resolve, basename, dirname } from "node:path"
import { tmpdir } from "node:os"
import { randomUUID } from "node:crypto"
import { fileURLToPath } from "node:url"
import { parse } from "dotenv"

export function custodyKeyField(bytes) {
	if (bytes.length !== 32) throw Error("Recovery key must contain exactly 32 bytes")
	const encoded = bytes.toString("base64")
	if (!Buffer.from(encoded, "base64").equals(bytes)) throw Error("Recovery key encoding mismatch")
	return { name: "key_base64", value: encoded, type: 1 }
}

export function selectCustodyKeys(keys, requiredKeys) {
	for (const required of requiredKeys)
		if (!keys.includes(required)) throw Error("Remote backup has no local key")
	return keys.filter((name) => requiredKeys.has(name))
}

export function prepareVaultCustody(root) {
	const base = join(root, "artifacts/beta-environments")
	const folders = ["Claves de respaldo", "Operativo", "Preview", "Recuperacion"].map((name) => ({
		id: randomUUID(),
		name: "Fastt - Fase 2 - " + name,
	}))
	const items = []
	function note(folder, name, notes, fields = []) {
		items.push({
			id: randomUUID(),
			organizationId: null,
			folderId: folders[folder].id,
			type: 2,
			reprompt: 0,
			name,
			notes,
			favorite: false,
			secureNote: { type: 0 },
			fields,
		})
	}
	const remoteCopies = []
	const requiredKeys = new Set()
	for (const name of readdirSync(base).filter((n) => n.startsWith("cloud-copy-"))) {
		const path = join(base, name, "report.json")
		if (!existsSync(path)) continue
		const cloud = JSON.parse(readFileSync(path))
		if (cloud.verified !== true) continue
		if (!/^cycle-[a-f0-9-]+$/.test(cloud.cycle)) throw Error("Invalid cycle reference")
		const cycle = JSON.parse(readFileSync(join(base, cloud.cycle, "report.json")))
		const dbName = basename(dirname(resolve(root, cycle.evidence.database)))
		const objectsName = basename(dirname(resolve(root, cycle.evidence.objects)))
		if (!/^restore-[a-f0-9]+$/.test(dbName) || !/^objects-[a-f0-9-]+$/.test(objectsName))
			throw Error("Invalid key references")
		const keyNames = [dbName.slice("restore-".length) + ".key", objectsName + ".key"]
		keyNames.forEach((n) => requiredKeys.add(n))
		remoteCopies.push({
			report: name,
			cycle: cloud.cycle,
			finishedAt: cloud.finishedAt,
			prefix: cloud.remotePrefix,
			keys: keyNames,
			uploads: cloud.uploads,
		})
	}
	const keys = readdirSync(join(base, "keys"))
		.filter((n) => /^(?:[a-f0-9]+|objects-[a-f0-9-]+)\.key$/.test(n))
		.sort()
	const selectedKeys = selectCustodyKeys(keys, requiredKeys)
	for (const name of selectedKeys) {
		const path = join(base, "keys", name)
		if (!lstatSync(path).isFile()) throw Error("Recovery key must be a regular file")
		const object = name.startsWith("objects-")
		const run = object ? name.slice(0, -4) : "restore-" + name.slice(0, -4)
		const reportPath = join(base, run, "report.json")
		const report = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath)) : {}
		const metadata = {
			keyIdentifier: name,
			sourceReport: `artifacts/beta-environments/${run}/report.json`,
			createdAt: report.startedAt,
			algorithm: "aes-256-gcm",
			encoding: "base64 -> 32 raw bytes",
			encryption: object ? "archive contains IV and tag" : report.encryption,
			verifiedExternalCopies: remoteCopies.filter((c) => c.keys.includes(name)).map((c) => c.cycle),
		}
		note(
			0,
			`Fastt - Clave ${object ? "archivos" : "base"} - ${name.slice(0, -4)}`,
			JSON.stringify(metadata, null, 2),
			[custodyKeyField(readFileSync(path))]
		)
	}
	const groups = [
		["Base de datos", /^(DATABASE_URL|DIRECT_URL|SUPABASE_DB_POOLER_URL|SUPABASE_DB_URL)$/],
		["Autenticacion", /^SUPABASE_(?!DB_)/],
		["Imagenes R2", /^R2_(?!DOCUMENTS_)/],
		["Documentos R2", /^R2_DOCUMENTS_/],
		["Cache", /^(UPSTASH_|REDIS_)/],
		["Correo", /^(RESEND_|EMAIL_)/],
		["Aplicacion e integraciones", /^(CRON_SECRET|PROVIDER_INTEGRATION_SECRETS_)/],
	]
	for (const [file, folder, label] of [
		[".env", 1, "Operativo local"],
		[".env.preview.local", 2, "Preview"],
	]) {
		if (!existsSync(join(root, file))) continue
		const env = parse(readFileSync(join(root, file)))
		for (const [name, pattern] of groups) {
			const entries = Object.entries(env).filter(
				([key, value]) => pattern.test(key) && value.trim()
			)
			if (
				folder === 2 &&
				name === "Correo" &&
				entries.length === 1 &&
				entries[0][0] === "EMAIL_PROVIDER" &&
				entries[0][1] === "log"
			)
				continue
			if (entries.length)
				note(
					folder,
					`Fastt - ${label} - ${name}`,
					`Fuente: ${file}. Copia de custodia al ${new Date().toISOString()}. No se cambiaron valores. No implica que toda esta configuracion este desplegada.`,
					entries.map(([name, value]) => ({ name, value, type: 1 }))
				)
		}
	}
	note(
		3,
		"Fastt - Recuperacion - LEER PRIMERO",
		[
			"Custodia de fase 2. No contiene la contrasena maestra de Bitwarden, cookies, sesiones ni MFA.",
			"Las claves key_base64 deben decodificarse a exactamente 32 bytes; no usar la cadena base64 como clave binaria.",
			"Relacionar cada copia externa con sus dos claves y manifiesto. Nunca subir claves al bucket de respaldos.",
			"Procedimiento canonico: docs/runbooks/beta-recovery.md. Objetivos aceptados: RTO <=24h; RPO <=24h. No son garantias certificadas.",
			"Las credenciales se separaron por entorno. Las passwords de acceso humano a consolas que no estaban en los archivos locales no se han inventado ni recuperado del navegador.",
			"Cada respaldo futuro genera claves nuevas: esta importacion solo cubre las claves existentes en esta fecha. Repetir custodia sin reimportar elementos ya existentes.",
			"No borrar originales ni copias antiguas hasta verificar recuperacion con las claves custodiadas. Retencion pendiente de decision del titular.",
			"Falta comprobar sincronizacion y recuperacion desde otro dispositivo bajo control del titular. Guardar el acceso a Bitwarden y sus medios de recuperacion fuera de esta misma boveda.",
			"COPIAS EXTERNAS VERIFICADAS\n" +
				JSON.stringify({ bucket: "fastt-documents-development", copies: remoteCopies }, null, 2),
		].join("\n\n")
	)
	return {
		payload: { encrypted: false, folders, items },
		summary: {
			items: items.length,
			keyItems: selectedKeys.length,
			remoteCopies: remoteCopies.length,
			configurationItems: items.filter((i) => [folders[1].id, folders[2].id].includes(i.folderId))
				.length,
			allVerifiedRemoteKeysIncluded: true,
			names: items.map((i) => i.name),
		},
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	if (process.argv[2] !== "--prepare")
		throw Error("Use --prepare only for an explicitly authorized vault import")
	const { payload, summary } = prepareVaultCustody(process.cwd())
	const directory = mkdtempSync(join(tmpdir(), "fastt-vault-custody-"))
	const path = join(directory, "phase2-custody.json")
	writeFileSync(path, JSON.stringify(payload), { mode: 0o600, flag: "wx" })
	// Print only the path and inventory. Never print payloads or keys.
	console.log(JSON.stringify({ path, ...summary }))
}
