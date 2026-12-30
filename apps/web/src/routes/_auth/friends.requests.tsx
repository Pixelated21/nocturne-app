import { createFileRoute } from "@tanstack/react-router";

import { RequestsPage } from "@/features/friends/friends-page";

export const Route = createFileRoute("/_auth/friends/requests")({
	component: RequestsPage,
});
