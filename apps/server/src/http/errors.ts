const statuses = {
	VALIDATION: 422,
	UNAUTHENTICATED: 401,
	FORBIDDEN: 403,
	DEMO_RESTRICTED: 403,
	NOT_FOUND: 404,
	CONFLICT: 409,
	PARTY_FULL: 409,
	PARTY_LOCKED: 409,
	PARTY_ENDED: 410,
	PAYLOAD_TOO_LARGE: 413,
	RATE_LIMITED: 429,
	CATALOG_UNAVAILABLE: 503,
	INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof statuses;

type ErrorDetails = { fields?: Record<string, string>; retryAfter?: number };

/** The only error whose message and details reach the client. */
export class ApiError extends Error {
	readonly status: number;

	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly details: ErrorDetails = {},
	) {
		super(message);
		this.name = "ApiError";
		this.status = statuses[code];
	}
}

export type ErrorEnvelope = {
	error: { code: ErrorCode; message: string; requestId?: string } & ErrorDetails;
};

export const errorEnvelope = (error: ApiError, requestId: string): ErrorEnvelope => ({
	error: {
		code: error.code,
		message: error.message,
		...error.details,
		...(error.code === "INTERNAL" && { requestId }),
	},
});

/** Keeps the message and stack useful in logs without query parameters or addresses. */
export function describeForLog(error: unknown) {
	const scrub = (text: string) =>
		text
			.replace(/(api_key=|Bearer )[^&\s"']+/g, "$1[redacted]")
			.replace(/[^\s"'<>():,]+@[^\s"'<>():,]+\.[a-z]{2,}/gi, "[email]");
	if (!(error instanceof Error)) return { message: scrub(String(error).replace(/params:[\s\S]*/, "params: [redacted]")) };
	// Parameters can hold line breaks, even ones that look like stack frames: a
	// message loses everything after them, and is swapped into the stack whole.
	const message = (text: string) => scrub(text.replace(/params:[\s\S]*/, "params: [redacted]"));
	const stack = (text: string) =>
		scrub(
			error.message && text.includes(error.message)
				? text.replace(error.message, () => message(error.message))
				: text.replace(/params:[\s\S]*?(?=\n\s+at |$)/, "params: [redacted]"),
		);
	const cause = error.cause instanceof Error ? error.cause : undefined;
	return {
		name: error.name,
		message: message(error.message),
		stack: error.stack && stack(error.stack),
		cause: cause && message(cause.message),
	};
}
