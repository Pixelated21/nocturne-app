import { createFileRoute } from "@tanstack/react-router";

import { ImportJobPage } from "@/features/imports/import-page";

const states = ["matched", "ambiguous", "unmatched", "skipped"] as const;

export const Route = createFileRoute("/_auth/settings_/import/$jobId")({
	validateSearch: (search: Record<string, unknown>): { state?: (typeof states)[number] } => ({
		state: states.find((state) => state === search.state),
	}),
	component: function ImportJob() {
		const { jobId } = Route.useParams();
		const { state } = Route.useSearch();
		return <ImportJobPage key={jobId} id={jobId} state={state} />;
	},
});
