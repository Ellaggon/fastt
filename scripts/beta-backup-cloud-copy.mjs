import { createDecipheriv, createHash, randomUUID } from "node:crypto"
import { readFileSync, writeFileSync, mkdirSync, realpathSync, mkdtempSync, rmSync } from "node:fs"
import { resolve, join, dirname, basename } from "node:path"
import { tmpdir } from "node:os"
import { fileURLToPath } from "node:url"
import { parse } from "dotenv"
import {
	S3Client,
	ListBucketsCommand,
	ListObjectsV2Command,
	PutObjectCommand,
	GetObjectCommand,
} from "@aws-sdk/client-s3"
import { resources } from "./beta-environment-audit.mjs"
import { openArchive, restoreArchive, isRecoveryBackupKey } from "./beta-object-recovery.mjs"

const digest = (value) => createHash("sha256").update(value).digest("hex")
const AUTHORIZED_BUCKET = "bucket_b39cc3a4df9b20889ceb"
export function checkCloudBudget({ currentBytes, recoveryBytes, uploadBytes, bucketsReadable }) {
	if (
		!bucketsReadable ||
		![currentBytes, recoveryBytes, uploadBytes].every((v) => Number.isSafeInteger(v) && v >= 0)
	)
		throw Error("Live storage inventory unavailable")
	if (
		uploadBytes > 32 * 1024 * 1024 ||
		currentBytes + uploadBytes > 1000000000 ||
		recoveryBytes + uploadBytes > 512 * 1024 * 1024
	)
		throw Error("Conservative storage budget exceeded; no automatic deletion or upgrade")
	return true
}
export function recoveryManifest(database, objects, ids) {
	if (
		database.encryption?.algorithm !== "aes-256-gcm" ||
		!/^[0-9a-f]{24}$/.test(database.encryption.iv) ||
		!/^[0-9a-f]{32}$/.test(database.encryption.tag)
	)
		throw Error("Invalid database encryption metadata")
	return {
		version: 1,
		cycle: ids.cycle,
		database: {
			file: "database.aes256gcm",
			keyIdentifier: ids.database,
			sha256: database.encryptedBackupSha256,
			plaintextSha256: database.plaintextBackupSha256,
			algorithm: "aes-256-gcm",
			iv: database.encryption.iv,
			tag: database.encryption.tag,
		},
		objects: {
			file: "objects.aes256gcm",
			keyIdentifier: ids.objects,
			sha256: objects.encryptedBackupSha256,
			format: "aes-256-gcm:12-byte-iv:16-byte-tag:ciphertext",
		},
		keysIncluded: false,
	}
}
async function inventory(client, bucket) {
	let token,
		bytes = 0,
		recoveryBytes = 0,
		count = 0
	do {
		const page = await client.send(
			new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
			{ abortSignal: AbortSignal.timeout(20000) }
		)
		for (const object of page.Contents ?? []) {
			bytes += object.Size ?? 0
			if (isRecoveryBackupKey(object.Key)) recoveryBytes += object.Size ?? 0
			if (++count > 5000) throw Error("Live inventory safety bound exceeded")
		}
		token = page.NextContinuationToken
	} while (token)
	return { bytes, recoveryBytes, count }
}
async function main() {
	if (process.argv[2] !== "--upload" || !process.argv[3])
		throw Error("Use --upload with an approved cycle report")
	const root = process.cwd(),
		base = realpathSync(resolve(root, "artifacts/beta-environments"))
	const safe = (value) => {
		const path = realpathSync(resolve(root, value))
		if (!path.startsWith(base + "/") || path.startsWith(join(base, "keys") + "/"))
			throw Error("Unexpected artifact path")
		return path
	}
	const cyclePath = safe(process.argv[3]),
		cycleDir = basename(dirname(cyclePath))
	if (!/^cycle-[0-9a-f-]{36}$/.test(cycleDir) || basename(cyclePath) !== "report.json")
		throw Error("Unexpected cycle report")
	const reportDir = join(base, "cloud-copy-" + randomUUID())
	mkdirSync(reportDir, { mode: 0o700 })
	const report = {
		version: 1,
		startedAt: new Date().toISOString(),
		cycle: cycleDir,
		authorizedDestination: AUTHORIZED_BUCKET,
		verified: false,
		keysUploaded: false,
		destructiveChanges: false,
		uploads: [],
		phaseTwoComplete: false,
	}
	let admin, storage, temporary
	try {
		const cycle = JSON.parse(readFileSync(cyclePath))
		if (cycle.scopedResult !== "passed" || cycle.assessment?.dataRecoveryScopePassed !== true)
			throw Error("Cycle recovery not approved")
		const dbPath = safe(cycle.evidence.database),
			objectsPath = safe(cycle.evidence.objects)
		const dbId = basename(dirname(dbPath)),
			objectId = basename(dirname(objectsPath))
		if (!/^restore-[0-9a-f]{32}$/.test(dbId) || !/^objects-[0-9a-f-]{36}$/.test(objectId))
			throw Error("Unexpected evidence folders")
		const db = JSON.parse(readFileSync(dbPath)),
			objects = JSON.parse(readFileSync(objectsPath))
		const dbKeyId = dbId.slice("restore-".length)
		const manifest = recoveryManifest(db, objects, {
			cycle: cycleDir,
			database: dbKeyId,
			objects: objectId,
		})
		const payloads = [
			{
				name: "database.aes256gcm",
				bytes: readFileSync(safe(join(dirname(dbPath), "database.dump.aes256gcm"))),
			},
			{
				name: "objects.aes256gcm",
				bytes: readFileSync(safe(join(dirname(objectsPath), "objects.aes256gcm"))),
			},
			{ name: "manifest.json", bytes: Buffer.from(JSON.stringify(manifest, null, 2) + "\n") },
		]
		if (
			digest(payloads[0].bytes) !== db.encryptedBackupSha256 ||
			digest(payloads[1].bytes) !== objects.encryptedBackupSha256
		)
			throw Error("Local encrypted archive integrity failed")
		const env = parse(readFileSync(join(root, ".env")))
		if (
			resources(env).documents !== AUTHORIZED_BUCKET ||
			env.R2_ACCOUNT_ID !== env.R2_DOCUMENTS_ACCOUNT_ID ||
			env.R2_BUCKET_NAME === env.R2_DOCUMENTS_BUCKET_NAME
		)
			throw Error("Destination is not the authorized separate private bucket")
		const client = (prefix) =>
			new S3Client({
				region: "auto",
				endpoint: `https://${env[prefix + "_ACCOUNT_ID"]}.r2.cloudflarestorage.com`,
				maxAttempts: 1,
				credentials: {
					accessKeyId: env[prefix + "_ACCESS_KEY_ID"],
					secretAccessKey: env[prefix + "_SECRET_ACCESS_KEY"],
				},
			})
		admin = client("R2")
		storage = client("R2_DOCUMENTS")
		const buckets =
			(await admin.send(new ListBucketsCommand({}), { abortSignal: AbortSignal.timeout(20000) }))
				.Buckets ?? []
		const names = buckets.map((b) => b.Name)
		if (
			!names.includes(env.R2_BUCKET_NAME) ||
			!names.includes(env.R2_DOCUMENTS_BUCKET_NAME) ||
			names.length > 20
		)
			throw Error("Full account inventory could not be established")
		let currentBytes = 0,
			recoveryBytes = 0
		for (const name of names) {
			const usage = await inventory(admin, name)
			currentBytes += usage.bytes
			if (name === env.R2_DOCUMENTS_BUCKET_NAME) recoveryBytes = usage.recoveryBytes
		}
		const uploadBytes = payloads.reduce((sum, p) => sum + p.bytes.length, 0)
		checkCloudBudget({ currentBytes, recoveryBytes, uploadBytes, bucketsReadable: true })
		report.liveBudgetCheck = {
			currentAccountBytes: currentBytes,
			existingRecoveryBytes: recoveryBytes,
			uploadBytes,
			buckets: names.length,
			passed: true,
			futureZeroBillingGuaranteed: false,
		}
		const prefix = "recovery-backups/v1/" + cycleDir + "/"
		const downloaded = []
		for (const payload of payloads) {
			const key = prefix + payload.name
			let existed = false
			try {
				await storage.send(
					new PutObjectCommand({
						Bucket: env.R2_DOCUMENTS_BUCKET_NAME,
						Key: key,
						Body: payload.bytes,
						ContentType: payload.name.endsWith(".json")
							? "application/json"
							: "application/octet-stream",
						IfNoneMatch: "*",
					}),
					{ abortSignal: AbortSignal.timeout(60000) }
				)
			} catch (error) {
				if (error.$metadata?.httpStatusCode !== 412) throw error
				existed = true
			}
			const response = await storage.send(
				new GetObjectCommand({ Bucket: env.R2_DOCUMENTS_BUCKET_NAME, Key: key }),
				{ abortSignal: AbortSignal.timeout(60000) }
			)
			const bytes = Buffer.from(await response.Body.transformToByteArray())
			if (digest(bytes) !== digest(payload.bytes)) throw Error("Downloaded encrypted copy differs")
			downloaded.push(bytes)
			report.uploads.push({
				file: payload.name,
				bytes: bytes.length,
				sha256: digest(bytes),
				reusedWithoutOverwrite: existed,
				downloadedAndMatched: true,
			})
		}
		const decipher = createDecipheriv(
			"aes-256-gcm",
			readFileSync(join(base, "keys", dbKeyId + ".key")),
			Buffer.from(db.encryption.iv, "hex")
		)
		decipher.setAuthTag(Buffer.from(db.encryption.tag, "hex"))
		const plain = Buffer.concat([decipher.update(downloaded[0]), decipher.final()])
		if (digest(plain) !== db.plaintextBackupSha256)
			throw Error("Downloaded database cannot be authenticated")
		plain.fill(0)
		temporary = mkdtempSync(join(tmpdir(), "fastt-cloud-recovery-"))
		const restored = restoreArchive(
			openArchive(downloaded[1], readFileSync(join(base, "keys", objectId + ".key"))),
			temporary
		)
		if (restored.length !== objects.restoredObjects.length)
			throw Error("Downloaded object archive is incomplete")
		report.remotePrefix = prefix
		report.downloadedDatabaseAuthenticatedAgainstPreviouslyRestoredDump = true
		report.downloadedObjectsRestored = restored.length
		report.manifestDownloadedAndMatched = digest(downloaded[2]) === digest(payloads[2].bytes)
		report.keyCustodyOutsideCloud = true
		report.keyCustodyOutsideWorkstationVerified = false
		report.independentCloudAccountVerified = false
		report.verified = true
	} catch {
		report.failure = "Cloud copy failed; no raw configuration or object contents emitted"
		process.exitCode = 1
	} finally {
		admin?.destroy()
		storage?.destroy()
		if (temporary) {
			rmSync(temporary, { recursive: true })
			report.temporaryRecoveryTargetRemoved = true
		}
		report.finishedAt = new Date().toISOString()
		writeFileSync(join(reportDir, "report.json"), JSON.stringify(report, null, 2) + "\n", {
			mode: 0o600,
			flag: "wx",
		})
		console.log(
			JSON.stringify(
				{
					report: join("artifacts/beta-environments", basename(reportDir), "report.json"),
					verified: report.verified,
					objectsStored: report.uploads.length,
					keysUploaded: false,
				},
				null,
				2
			)
		)
	}
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
