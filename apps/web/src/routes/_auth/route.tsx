import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

import { meQuery, profileKeys } from "@/features/profile/queries";
import { ApiRequestError } from "@/lib/errors";
import { safeRedirect } from "@/lib/redirect";

/** Signed-in pages. The API enforces access; this only picks where to send a visitor. */
export const Route = createFileRoute("/_auth")({
	ssr: false,
	component: Outlet,
	beforeLoad: async ({ context, location }) => {
		await context.queryClient.fetchQuery({ ...meQuery(), staleTime: 30_000 }).catch((error) => {
			// Only "not signed in" redirects; an outage must not look like a sign-out (W5).
			if (error instanceof ApiRequestError && error.status === 401) {
				// A cached account means they were signed in a moment ago: say why they are here.
				const ended = !!context.queryClient.getQueryData(profileKeys.me);
				const back = safeRedirect(location.href);
				throw redirect({ to: "/login", search: { ...(ended && { ended }), ...(back && { redirect: back }) } });
			}
			throw error;
		});
	},
});
