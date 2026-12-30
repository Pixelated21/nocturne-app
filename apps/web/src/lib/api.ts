import type { App } from "@nocturne/server/app";
import { clientAddressHeader, signClientAddress } from "@nocturne/env/client-address";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestHeader, getRequestIP } from "@tanstack/react-start/server";

import { createApi } from "./create-api";

/**
 * In the browser the API is on the same origin. During SSR it is reached on the
 * private network with the visitor's `cookie` header and signed address only.
 */
export const getApi = createIsomorphicFn()
	.server(() => {
		const url = process.env.INTERNAL_API_URL;
		if (!url) throw new Error("Missing or invalid environment variables: INTERNAL_API_URL");
		const headers: Record<string, string> = {};
		const cookie = getRequestHeader("cookie");
		if (cookie) headers.cookie = cookie;
		// Without the signature the limiter would count every visitor as this server.
		const trusted = process.env.TRUSTED_IP_HEADER;
		const address = trusted ? getRequestHeader(trusted) : getRequestIP();
		const secret = process.env.INTERNAL_PROXY_SECRET;
		if (address && secret) headers[clientAddressHeader] = signClientAddress(address, secret);
		return createApi<App>(url, { headers });
	})
	.client(() => createApi<App>(window.location.origin));
