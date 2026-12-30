import { useNavigate, useRouter } from "@tanstack/react-router";

import { safeRedirect } from "./redirect";

/** Sends a visitor to sign in, and back to this page afterwards. */
export function useSignIn() {
	const navigate = useNavigate();
	const router = useRouter();
	return () => void navigate({ to: "/login", search: { redirect: safeRedirect(router.state.location.href) } });
}
