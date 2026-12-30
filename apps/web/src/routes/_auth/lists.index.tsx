import { createFileRoute } from "@tanstack/react-router";

import { ListsPage } from "@/features/lists/lists-page";

export const Route = createFileRoute("/_auth/lists/")({
	validateSearch: (search: Record<string, unknown>): { add?: string } =>
		typeof search.add === "string" ? { add: search.add } : {},
	component: function Lists() {
		const { add } = Route.useSearch();
		return <ListsPage add={add} />;
	},
});
