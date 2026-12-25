import { env } from "cloudflare:workers"

export function getWorkersRuntime(): { connectionString?: string } {
	return { connectionString: env.FASTT_PREVIEW_DB?.connectionString }
}
