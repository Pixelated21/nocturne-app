import { createFileRoute } from "@tanstack/react-router";

import { ListsPage } from "@/features/lists/lists-page";

export const Route = createFileRoute("/_auth/lists/$id")({
	component: function List() {
		const { id } = Route.useParams();
		return <ListsPage id={id} />;
	},
});
