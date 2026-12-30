import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite-plus";

const api = process.env.API_PROXY_TARGET ?? "http://localhost:3000";

export default defineConfig({
	server: {
		port: 3001,
		// One origin in development too. Vite's proxy carries the WebSocket upgrades;
		// HTTP is taken by Nitro's dev middleware first, so it needs `devProxy` below.
		proxy: { "/api": { target: api, ws: true } },
	},
	resolve: {
		tsconfigPaths: true,
	},
	plugins: [
		tailwindcss(),
		tanstackStart(),
		nitro({ devProxy: { "/api/**": { target: api, changeOrigin: false } } }),
		viteReact(),
	],
});
