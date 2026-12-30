import { defineConfig } from "tsdown";

export default defineConfig({
	// The purge ships beside the server: the licence ends on the host that holds the data.
	entry: { index: "./src/index.ts", "purge-tmdb": "../../scripts/purge-tmdb.ts" },
	format: "esm",
	outDir: "./dist",
	clean: true,
	// The image holds only `dist`, so every dependency goes in the bundle.
	deps: { alwaysBundle: [/.*/], onlyBundle: false },
	copy: [
		// The server migrates on start and reads these next to its bundle.
		{ from: "../../packages/db/src/migrations", to: "./dist" },
		// ODbL: the derived database and its notice travel with the server.
		{ from: "../../packages/db/seed/anime-map.json", to: "./dist/licenses/anime-map" },
		{ from: "../../packages/db/seed/anime-map.LICENSE.md", to: "./dist/licenses/anime-map", rename: "LICENSE.md" },
	],
});
