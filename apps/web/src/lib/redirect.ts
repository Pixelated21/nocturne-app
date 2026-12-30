/**
 * Where to go after signing in. It comes from the address bar, so only a path on
 * this site is accepted, and never back to the sign-in forms themselves.
 */
export function safeRedirect(value: unknown): string | undefined {
	if (typeof value !== "string" || !/^\/(?![/\\])[^\\]*$/.test(value)) return;
	// Browsers drop tabs and line breaks from an address, which can turn a path into a host.
	if ([...value].some((character) => character < " ")) return;
	if (/^\/(login|signup)([/?#]|$)/.test(value)) return;
	return value;
}
