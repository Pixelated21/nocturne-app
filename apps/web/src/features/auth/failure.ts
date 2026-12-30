/** Error text for the sign-in and sign-up forms. */
export type AuthFailure = {
	status: number;
	message?: string;
	error?: { code?: string; message?: string; retryAfter?: number };
};

export function describeAuthFailure(failure: AuthFailure) {
	if (failure.status === 429) {
		return { message: "Too many attempts.", retryAfter: failure.error?.retryAfter ?? 60 };
	}
	if (failure.status === 401) return { message: "That email and password do not match." };
	// Better Auth puts its message at the top; our envelope nests it under `error`.
	const message = failure.message ?? failure.error?.message;
	return { message: failure.status < 500 && message ? message : "Something went wrong. Try again." };
}
