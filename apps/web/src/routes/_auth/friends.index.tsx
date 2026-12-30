import { createFileRoute } from "@tanstack/react-router";

import { FriendsPage } from "@/features/friends/friends-page";

export const Route = createFileRoute("/_auth/friends/")({
	validateSearch: (search: Record<string, unknown>): { q?: string } =>
		typeof search.q === "string" && search.q ? { q: search.q } : {},
	component: function Friends() {
		const { q } = Route.useSearch();
		return <FriendsPage q={q ?? ""} />;
	},
});
