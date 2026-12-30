import { createFileRoute } from "@tanstack/react-router";

import { DiscoverPage } from "@/features/catalog/discover-page";

export const Route = createFileRoute("/_auth/discover")({
	component: DiscoverPage,
});
