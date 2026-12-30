import { createFileRoute } from "@tanstack/react-router";

import { type MediaType, providersQuery } from "@/features/titles/queries";
import { TitleOverview } from "@/features/titles/title-pages";

export const Route = createFileRoute("/title/$type/$tmdbId/")({
	loader: ({ context, params }) =>
		context.queryClient.prefetchQuery(
			providersQuery(params.type as MediaType, Number(params.tmdbId)),
		),
	component: function Overview() {
		const { type, tmdbId } = Route.useParams();
		return <TitleOverview type={type as MediaType} id={Number(tmdbId)} />;
	},
});
