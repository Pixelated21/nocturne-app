const local = {
	/** Test API: the real app plus test-only routes. */
	api: 3000,
	/** Vite dev server with the `/api` proxy, as used in local development. */
	devWeb: 3001,
	/** Built web output, as it ships. */
	builtWeb: 3101,
	/** Built server bundle, as it ships. */
	builtServer: 3102,
	/** Live-mode API whose TMDB is a local fake. */
	catalogApi: 3103,
	/** Built web rendering on the server from the live-mode API. */
	liveWeb: 3104,
};

/** Against the production-like stack (e2e/stack/run.ts) every app is one origin. */
export const stack = process.env.E2E_STACK === "1";

export const ports = stack
	? { api: 3201, devWeb: 3201, builtWeb: 3201, builtServer: 3201, catalogApi: 3204, liveWeb: 3204 }
	: local;
