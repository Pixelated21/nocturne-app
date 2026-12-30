import { createFileRoute } from "@tanstack/react-router";

import { BrowsePage, browseSearch } from "@/features/catalog/browse-page";

export const Route = createFileRoute("/series")({
	validateSearch: browseSearch,
	component: function Browse() {
		return <BrowsePage type="tv" search={Route.useSearch()} />;
	},
});
