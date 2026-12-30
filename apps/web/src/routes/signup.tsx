import { createFileRoute } from "@tanstack/react-router";

import { AuthForm } from "@/features/auth/auth-form";
import { safeRedirect } from "@/lib/redirect";

export const Route = createFileRoute("/signup")({
	validateSearch: (search: Record<string, unknown>): { redirect?: string } =>
		safeRedirect(search.redirect) ? { redirect: safeRedirect(search.redirect) } : {},
	component: function Signup() {
		return <AuthForm mode="signup" redirect={Route.useSearch().redirect} />;
	},
});
