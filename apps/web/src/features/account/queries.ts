import { mutationOptions, type QueryClient, queryOptions } from "@tanstack/react-query";
import { minutes } from "@nocturne/ui/lib/wait";
import { toast } from "sonner";

import { authClient } from "@/lib/auth-client";
import { getApi } from "@/lib/api";
import { describeAuthFailure } from "@/features/auth/failure";
import { unwrap } from "@/lib/errors";

export const accountKeys = { sessions: ["account", "sessions"] as const };

export const sessionsQuery = () =>
	queryOptions({
		queryKey: accountKeys.sessions,
		queryFn: ({ signal }) => unwrap(getApi().api.me.sessions.get({ fetch: { signal } })),
		retry: false,
	});

/** One session by id, or every one but this browser's. */
export const endSessionsMutation = (queryClient: QueryClient) =>
	mutationOptions({
		mutationFn: (id: string | null) =>
			unwrap(id ? getApi().api.me.sessions({ id }).delete() : getApi().api.me.sessions.delete()),
		onError: (error) => toast.error("Not signed out", { description: error.message }),
		onSettled: () => queryClient.invalidateQueries({ queryKey: accountKeys.sessions }),
	});

/** The server ends every other session and gives this browser a new one. */
export const changePasswordMutation = (queryClient: QueryClient) =>
	mutationOptions({
		mutationFn: async (body: { currentPassword: string; newPassword: string }) => {
			const { error } = await authClient.changePassword(body);
			if (!error) return;
			if (error.code === "INVALID_PASSWORD") throw new PasswordError("current", "That password is not right.");
			const { message, retryAfter } = describeAuthFailure(error);
			throw new PasswordError(
				error.code?.startsWith("PASSWORD_") ? "new" : "form",
				retryAfter ? `${message} Try again in ${minutes(retryAfter)}.` : message,
			);
		},
		onSuccess: () => queryClient.invalidateQueries({ queryKey: accountKeys.sessions }),
	});

/** Which part of the password form a refusal is about. */
export class PasswordError extends Error {
	constructor(
		readonly field: "current" | "new" | "form",
		message: string,
	) {
		super(message);
	}
}

export const deleteAccountMutation = () =>
	mutationOptions({
		mutationFn: (password: string) => unwrap(getApi().api.me.delete({ password })),
		// A full load: nothing cached about the account survives it.
		onSuccess: () => window.location.assign("/"),
	});
