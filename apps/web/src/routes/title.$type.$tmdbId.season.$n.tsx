import { createFileRoute, notFound } from "@tanstack/react-router";

import { titleHead } from "@/features/titles/head";
import { seasonQuery, titleQuery } from "@/features/titles/queries";
import { SeasonPage } from "@/features/titles/title-pages";

export const Route = createFileRoute("/title/$type/$tmdbId/season/$n")({
	validateSearch: (search: Record<string, unknown>): { view?: "list" } => ({
		view: search.view === "list" ? "list" : undefined,
	}),
	loader: async ({ context, params }) => {
		if (params.type !== "tv" || !/^\d{1,4}$/.test(params.n)) throw notFound();
		const id = Number(params.tmdbId);
		const season = Number(params.n);
		await context.queryClient.prefetchQuery(seasonQuery(id, season));
		return {
			title: context.queryClient.getQueryData(titleQuery("tv", id).queryKey),
			season,
		};
	},
	head: ({ loaderData }) => titleHead(loaderData?.title, loaderData?.season),
	component: function Season() {
		const { tmdbId, n } = Route.useParams();
		const { view } = Route.useSearch();
		return <SeasonPage id={Number(tmdbId)} number={Number(n)} list={view === "list"} />;
	},
});
