/**
 * Headers for every document the web server renders (ARCHITECTURE.md section 11).
 * The dev server injects its own inline scripts, so the policy applies to builds.
 * Styles allow inline: React style attributes and the toast and popup libraries need it.
 */
export function securityHeaders({ nonce, production }: { nonce: string; production: boolean }) {
	const headers: Record<string, string> = {
		"cache-control": "private, no-store",
		"x-content-type-options": "nosniff",
		"x-frame-options": "DENY",
		"referrer-policy": "strict-origin-when-cross-origin",
		"permissions-policy": "camera=(), geolocation=(), microphone=(self), display-capture=(self)",
	};
	if (!production) return headers;
	headers["strict-transport-security"] = "max-age=31536000";
	headers["content-security-policy"] = [
		"default-src 'self'",
		`script-src 'self' 'nonce-${nonce}'`,
		"style-src 'self' 'unsafe-inline'",
		"img-src 'self' https://image.tmdb.org data: blob:",
		"font-src 'self'",
		"connect-src 'self'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'self'",
		"frame-ancestors 'none'",
	].join("; ");
	return headers;
}
