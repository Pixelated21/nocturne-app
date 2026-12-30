/**
 * The web server calls the API from its own address during SSR. It passes the
 * visitor's address along, signed, so limits count the visitor. Server only.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const clientAddressHeader = "x-nocturne-client";

const mac = (address: string, secret: string) =>
	createHmac("sha256", secret).update(address).digest("hex");

export const signClientAddress = (address: string, secret: string) =>
	`${address}|${mac(address, secret)}`;

/** The address, or null when the value is absent or not signed with `secret`. */
export function verifyClientAddress(value: string | null, secret: string) {
	const [address, signature, ...rest] = value?.split("|") ?? [];
	if (!address || !signature || rest.length > 0 || !secret) return null;
	const expected = Buffer.from(mac(address, secret));
	const given = Buffer.from(signature);
	return given.length === expected.length && timingSafeEqual(given, expected) ? address : null;
}
