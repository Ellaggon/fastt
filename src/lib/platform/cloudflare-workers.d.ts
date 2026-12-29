declare module "cloudflare:workers" {
	export const env: {
		FASTT_PREVIEW_DB?: { connectionString: string }
	}
}
