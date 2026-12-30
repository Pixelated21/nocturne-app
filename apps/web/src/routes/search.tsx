import { createFileRoute } from "@tanstack/react-router";

import { SearchPage, searchSearch } from "@/features/catalog/search-page";

export const Route = createFileRoute("/search")({
	validateSearch: searchSearch,
	component: function Search() {
		return <SearchPage search={Route.useSearch()} />;
	},
});
