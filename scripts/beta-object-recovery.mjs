import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto"
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { resolve, join } from "node:path"
import { tmpdir } from "node:os"
import { fileURLToPath } from "node:url"
import { parse } from "dotenv"
import { S3Client, ListObjectsV2Command, GetObjectCommand } from "@aws-sdk/client-s3"
import { fingerprint, resources } from "./beta-environment-audit.mjs"

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex")
export const isRecoveryBackupKey = (key) => String(key).startsWith("recovery-backups/")
export function sealArchive(value, key) {
	const iv = randomBytes(12),
		cipher = createCipheriv("aes-256-gcm", key, iv)
	const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
	return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
}
export function openArchive(bytes, key) {
	const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12))
	decipher.setAuthTag(bytes.subarray(12, 28))
	return JSON.parse(
		Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8")
	)
}
export function restoreArchive(value, target) {
	if (value.version !== 1 || !Array.isArray(value.objects)) throw Error("Invalid archive")
	const results = []
	for (const [index, object] of value.objects.entries()) {
		const bytes = Buffer.from(object.bytes, "base64")
		if (sha(bytes) !== object.sha256 || bytes.length !== object.size)
			throw Error("Object integrity check failed")
		// Original keys stay in the encrypted archive, never become filesystem paths.
		const file = join(target, String(index) + ".object")
		writeFileSync(file, bytes, { flag: "wx", mode: 0o600 })
		if (sha(readFileSync(file)) !== object.sha256) throw Error("Restored object differs")
		results.push({
			object: fingerprint("object", object.bucket + ":" + object.key),
			size: bytes.length,
			sha256: object.sha256,
		})
	}
	return results
}
async function list(client, bucket) {
	const found = []
	let token
	do {
		const response = await client.send(
			new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
			{ abortSignal: AbortSignal.timeout(30000) }
		)
		found.push(
			...(response.Contents ?? [])
				.filter((o) => !isRecoveryBackupKey(o.Key))
				.map((o) => ({ key: o.Key, etag: o.ETag, size: o.Size }))
		)
		if (found.length > 500) throw Error("Object-count safety limit exceeded")
		token = response.NextContinuationToken
	} while (token)
	return found.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}
async function main() {
	const root = process.cwd(),
		run = randomUUID(),
		dir = resolve(root, "artifacts/beta-environments", "objects-" + run)
	const keyDir = resolve(root, "artifacts/beta-environments/keys")
	mkdirSync(dir, { recursive: true, mode: 0o700 })
	mkdirSync(keyDir, { recursive: true, mode: 0o700 })
	const report = {
		version: 1,
		observedAt: new Date().toISOString(),
		scope: "r2-read-only-export-and-filesystem-byte-recovery-not-hosted-s3-disaster-recovery",
		sourceWrites: false,
		restored: false,
		phaseTwoComplete: false,
		excludedRecoveryPrefix: "recovery-backups/",
		buckets: [],
		excludes: [
			"R2 service provisioning, permissions, CORS, lifecycle and public access",
			"external key custody and scheduled backups",
		],
	}
	const env = parse(readFileSync(join(root, ".env"))),
		configured = resources(env)
	let target
	try {
		const objects = []
		let total = 0
		const backupStart = performance.now()
		for (const [kind, prefix] of [
			["images", "R2"],
			["documents", "R2_DOCUMENTS"],
		]) {
			for (const field of ["ACCOUNT_ID", "BUCKET_NAME", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY"])
				if (!env[prefix + "_" + field]) throw Error("Storage configuration incomplete")
			const bucket = env[prefix + "_BUCKET_NAME"]
			const client = new S3Client({
				region: "auto",
				endpoint: `https://${env[prefix + "_ACCOUNT_ID"]}.r2.cloudflarestorage.com`,
				maxAttempts: 1,
				credentials: {
					accessKeyId: env[prefix + "_ACCESS_KEY_ID"],
					secretAccessKey: env[prefix + "_SECRET_ACCESS_KEY"],
				},
			})
			try {
				const before = await list(client, bucket)
				if (total + before.reduce((n, o) => n + o.size, 0) > 128 * 1024 * 1024)
					throw Error("Backup size safety limit exceeded")
				for (const item of before) {
					const response = await client.send(
						new GetObjectCommand({ Bucket: bucket, Key: item.key, IfMatch: item.etag }),
						{ abortSignal: AbortSignal.timeout(30000) }
					)
					const bytes = Buffer.from(await response.Body.transformToByteArray())
					if (bytes.length !== item.size) throw Error("Source object changed")
					total += bytes.length
					if (total > 128 * 1024 * 1024) throw Error("Backup size safety limit exceeded")
					objects.push({
						bucket: configured[kind],
						key: item.key,
						etag: item.etag,
						contentType: response.ContentType ?? null,
						size: bytes.length,
						sha256: sha(bytes),
						bytes: bytes.toString("base64"),
					})
				}
				if (JSON.stringify(before) !== JSON.stringify(await list(client, bucket)))
					throw Error("Source inventory changed during backup")
				report.buckets.push({
					kind,
					resource: configured[kind],
					objects: before.length,
					bytes: before.reduce((n, o) => n + o.size, 0),
					stableInventory: true,
				})
			} finally {
				client.destroy()
			}
		}
		const key = randomBytes(32),
			keyPath = join(keyDir, "objects-" + run + ".key"),
			backup = join(dir, "objects.aes256gcm")
		writeFileSync(keyPath, key, { flag: "wx", mode: 0o600 })
		writeFileSync(backup, sealArchive({ version: 1, objects }, key), { flag: "wx", mode: 0o600 })
		report.encryptedBackupSha256 = sha(readFileSync(backup))
		report.backupSeconds = Number(((performance.now() - backupStart) / 1000).toFixed(2))
		const recoveryStart = performance.now()
		target = mkdtempSync(join(tmpdir(), "fastt-phase2-object-restore-"))
		report.restoredObjects = restoreArchive(
			openArchive(readFileSync(backup), readFileSync(keyPath)),
			target
		)
		report.recoverySeconds = Number(((performance.now() - recoveryStart) / 1000).toFixed(3))
		report.restored = true
	} catch {
		report.failure = "Object recovery failed; configuration and object contents withheld"
		process.exitCode = 1
	} finally {
		if (target) {
			rmSync(target, { recursive: true })
			report.temporaryTargetRemoved = true
		}
		writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2) + "\n", {
			flag: "wx",
			mode: 0o600,
		})
		console.log(
			JSON.stringify(
				{
					report: join("artifacts/beta-environments", "objects-" + run, "report.json"),
					restored: report.restored,
					buckets: report.buckets,
					recoverySeconds: report.recoverySeconds ?? null,
				},
				null,
				2
			)
		)
	}
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
