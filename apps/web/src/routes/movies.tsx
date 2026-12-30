import { createFileRoute } from "@tanstack/react-router";

import { BrowsePage, browseSearch } from "@/features/catalog/browse-page";

export const Route = createFileRoute("/movies")({
	validateSearch: browseSearch,
	component: function Browse() {
		return <BrowsePage type="movie" search={Route.useSearch()} />;
	},
});
