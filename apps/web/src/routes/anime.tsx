import { createFileRoute } from "@tanstack/react-router";

import { BrowsePage, browseSearch } from "@/features/catalog/browse-page";

export const Route = createFileRoute("/anime")({
	validateSearch: browseSearch,
	component: function Browse() {
		return <BrowsePage type="anime" search={Route.useSearch()} />;
	},
});
