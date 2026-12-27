import base from "./astro.config.mjs"
import cloudflare from "@astrojs/cloudflare"
import { fileURLToPath } from "node:url"

export default {
	...base,
	vite: {
		...base.vite,
		resolve: {
			...base.vite?.resolve,
			alias: [
				{
					find: /^\.\/lib\/platform\/workers-runtime$/,
					replacement: fileURLToPath(
						new URL("./src/lib/platform/workers-runtime.cloudflare.ts", import.meta.url)
					),
				},
				...Object.entries(base.vite?.resolve?.alias ?? {}).map(([find, replacement]) => ({
					find,
					replacement,
				})),
			],
		},
	},
	adapter: cloudflare({
		configPath:
			process.env.FASTT_WORKERS_BUILD_PROFILE === "rehearsal"
				? "wrangler.rehearsal.jsonc"
				: "wrangler.jsonc",
		prerenderEnvironment: "node",
		inspectorPort: false,
		imageService: "passthrough",
	}),
}
