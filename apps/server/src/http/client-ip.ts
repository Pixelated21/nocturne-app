/**
 * The one place that decides which address a request came from. It removes every
 * forwarding header and leaves only `x-nocturne-ip`, which Better Auth and the
 * limiter read. Nothing downstream sees what the client claimed.
 */
import { isIPv4, isIPv6 } from "node:net";

import { clientAddressHeader, verifyClientAddress } from "@nocturne/env/client-address";

export const addressHeader = "x-nocturne-ip";

const forwardingHeaders = [
	addressHeader,
	clientAddressHeader,
	"cf-connecting-ip",
	"x-real-ip",
	"x-forwarded-for",
	"forwarded",
	"true-client-ip",
	"x-client-ip",
];

/** IPv4 as is; IPv6 reduced to its /64, since one customer usually holds all of it. */
export function addressKey(raw: string): string | null {
	const value = raw.trim();
	if (isIPv4(value)) return value;
	if (!isIPv6(value) || value.includes("%")) return null;
	// The URL parser gives the canonical form; then expand `::`.
	const canonical = new URL(`http://[${value}]`).hostname.slice(1, -1);
	const [head = "", tail] = canonical.split("::");
	const left = head ? head.split(":") : [];
	const right = tail ? tail.split(":") : [];
	const zeros = Array<string>(8 - left.length - right.length).fill("0");
	const groups = tail === undefined ? left : [...left, ...zeros, ...right];
	if (groups.slice(0, 5).every((group) => group === "0") && groups[5] === "ffff") {
		const [high = 0, low = 0] = groups.slice(6).map((group) => Number.parseInt(group, 16));
		return [high >> 8, high & 255, low >> 8, low & 255].join(".");
	}
	return `${groups.slice(0, 4).join(":")}:0:0:0:0`;
}

const isLoopback = (peer: string | undefined) =>
	peer === "::1" || !!peer?.replace("::ffff:", "").startsWith("127.");

type Options = {
	/** The header the proxy in front of us sets itself. Unset in local development. */
	trustedHeader?: "cf-connecting-ip" | "x-real-ip";
	secret: string;
	production: boolean;
};

export function createClientIp({ trustedHeader, secret, production }: Options) {
	const missing = new WeakSet<Request>();
	return {
		apply(request: Request, peer: string | undefined) {
			const { headers } = request;
			const signed = verifyClientAddress(headers.get(clientAddressHeader), secret);
			const fromProxy = trustedHeader ? headers.get(trustedHeader) : null;
			// The socket address is only a stand-in outside production.
			const raw = signed ?? fromProxy ?? (production ? null : peer);
			for (const name of forwardingHeaders) headers.delete(name);
			const address = raw ? addressKey(raw) : null;
			if (address) headers.set(addressHeader, address);
			// The container's own health check arrives over loopback with no header.
			else if (production && !isLoopback(peer)) missing.add(request);
		},
		isMissing: (request: Request) => missing.has(request),
	};
}

export type ClientIp = ReturnType<typeof createClientIp>;
