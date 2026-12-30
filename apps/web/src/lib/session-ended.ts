import type { QueryClient } from "@tanstack/react-query";

import { profileKeys } from "@/features/profile/queries";

import { ApiRequestError } from "./errors";
import { safeRedirect } from "./redirect";

/**
 * A 401 after this page had a signed-in account means the session ended elsewhere.
 * Retrying cannot help, so go to sign in.
 */
export function leaveEndedSession(queryClient: QueryClient, error: unknown) {
	if (typeof window === "undefined") return;
	if (!(error instanceof ApiRequestError) || error.status !== 401) return;
	if (!queryClient.getQueryData(profileKeys.me)) return;
	// The full load drops everything cached.
	const { pathname, search } = window.location;
	const back = safeRedirect(pathname + search);
	window.location.assign(`/login?ended=true${back ? `&redirect=${encodeURIComponent(back)}` : ""}`);
}
