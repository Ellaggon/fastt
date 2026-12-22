import { env } from "cloudflare:workers"

export function getWorkersRuntime(): { connectionString?: string } {
	const bindings = env as unknown as { FASTT_PREVIEW_DB?: { connectionString: string } }
	return { connectionString: bindings.FASTT_PREVIEW_DB?.connectionString }
}
