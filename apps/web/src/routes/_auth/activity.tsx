import { createFileRoute } from "@tanstack/react-router";

import { ActivityPage } from "@/features/activity/activity-page";

export const Route = createFileRoute("/_auth/activity")({
	validateSearch: (search: Record<string, unknown>): { scope?: "me" } =>
		search.scope === "me" ? { scope: "me" } : {},
	component: function Activity() {
		const { scope = "friends" } = Route.useSearch();
		return <ActivityPage key={scope} scope={scope} />;
	},
});
