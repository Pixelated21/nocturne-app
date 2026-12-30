import { createMiddleware, createStart } from "@tanstack/react-start";

import { securityHeaders } from "./lib/security-headers";

const headers = createMiddleware().server(async ({ next }) => {
	const nonce = crypto.randomUUID().replaceAll("-", "");
	const result = await next({ context: { nonce } });
	const values = securityHeaders({ nonce, production: import.meta.env.PROD });
	for (const [name, value] of Object.entries(values)) result.response.headers.set(name, value);
	return result;
});

export const startInstance = createStart(() => ({ requestMiddleware: [headers] }));
