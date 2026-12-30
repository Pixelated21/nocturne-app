import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { libraryFilters, LibraryPage } from "@/features/tracking/library-page";

export const Route = createFileRoute("/_auth/library")({
	validateSearch: libraryFilters,
	component: function Library() {
		const { status = "watching", type, sort = "updated", view } = Route.useSearch();
		const navigate = useNavigate({ from: Route.fullPath });
		return (
			<LibraryPage
				filters={{ status, type, sort }}
				view={view}
				onSort={(next) => void navigate({ search: (old) => ({ ...old, sort: next }) })}
			/>
		);
	},
});
