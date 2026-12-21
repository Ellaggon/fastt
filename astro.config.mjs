import { defineConfig, passthroughImageService } from "astro/config"
import vercel from "@astrojs/vercel"
import netlify from "@astrojs/netlify"
import node from "@astrojs/node"
import dotenv from "dotenv"
import path from "path"
import react from "@astrojs/react"
import tailwindcss from "@tailwindcss/vite"
import { assertVercelPreviewIsolation } from "./scripts/vercel-preview-isolation.mjs"
import { assertNetlifyEvaluationIsolation } from "./scripts/netlify-evaluation-isolation.mjs"

// Astro's defineConfig is identity: it does not invoke a ({ mode }) factory the
// way Vite does. Exporting a function hid `adapter`/`output` and broke `astro
// build` (NoAdapterInstalled) in CI and Vercel. Keep a static config object.
dotenv.config()
assertVercelPreviewIsolation(process.env)
assertNetlifyEvaluationIsolation(process.env)

const isVercel = process.env.VERCEL === "1"
const isNetlify = process.env.NETLIFY === "true"
if (isVercel && isNetlify) throw new Error("Select only one deployment platform")
const reactDevelopmentRuntime = {
	name: "fastt:react-development-runtime",
	configResolved(config) {
		if (config.command !== "serve") return
		config.optimizeDeps.esbuildOptions ??= {}
		config.optimizeDeps.esbuildOptions.define = {
			...config.optimizeDeps.esbuildOptions.define,
			"process.env.NODE_ENV": JSON.stringify("development"),
		}
	},
}

// https://astro.build/config
export default defineConfig({
	integrations: [react()],
	site: isNetlify ? process.env.URL : "https://fastt-five.vercel.app",
	output: "server",
	adapter: isVercel
		? vercel()
		: isNetlify
			? netlify({ imageCDN: false })
			: node({ mode: "standalone" }),
	image: {
		service: passthroughImageService(),
	},
	vite: {
		plugins: [reactDevelopmentRuntime, tailwindcss()],
		optimizeDeps: {
			include: ["zod", "lucide-react"],
		},
		resolve: {
			alias: {
				"@": path.resolve("./src"),
			},
		},
	},
})
