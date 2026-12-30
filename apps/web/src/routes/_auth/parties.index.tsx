import { createFileRoute } from "@tanstack/react-router";

import { PartiesPage } from "@/features/parties/parties-page";

export const Route = createFileRoute("/_auth/parties/")({
	component: PartiesPage,
});
