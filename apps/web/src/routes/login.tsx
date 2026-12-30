import { createFileRoute } from "@tanstack/react-router";

import { AuthForm } from "@/features/auth/auth-form";
import { safeRedirect } from "@/lib/redirect";

export const Route = createFileRoute("/login")({
	validateSearch: (search: Record<string, unknown>): { ended?: true; redirect?: string } => ({
		...(search.ended ? { ended: true as const } : {}),
		...(safeRedirect(search.redirect) ? { redirect: safeRedirect(search.redirect) } : {}),
	}),
	component: function Login() {
		const { ended, redirect } = Route.useSearch();
		return <AuthForm mode="signin" ended={ended} redirect={redirect} />;
	},
});
