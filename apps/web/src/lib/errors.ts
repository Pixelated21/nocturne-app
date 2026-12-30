import type { ErrorCode, ErrorEnvelope } from "@nocturne/server/errors";

export class ApiRequestError extends Error {
	constructor(
		readonly status: number,
		readonly code: ErrorCode,
		message: string,
		readonly fields?: Record<string, string>,
		readonly retryAfter?: number,
	) {
		super(message);
		this.name = "ApiRequestError";
	}
}

type TreatyResult<T> = {
	data: T;
	error: { status: unknown; value: unknown } | null;
	status: number;
};

/** Turns a Treaty result into data or a rejection, so failures never look like empty data. */
export async function unwrap<T>(request: Promise<TreatyResult<T>>): Promise<NonNullable<T>> {
	const { data, error, status } = await request;
	if (!error && data !== null && data !== undefined) return data;
	const envelope = (error?.value as Partial<ErrorEnvelope> | undefined)?.error;
	throw new ApiRequestError(
		status,
		envelope?.code ?? "INTERNAL",
		envelope?.message ?? "Something went wrong.",
		envelope?.fields,
		envelope?.retryAfter,
	);
}
