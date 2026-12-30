import { createFileRoute, notFound, Outlet } from "@tanstack/react-router";

import { titleHead } from "@/features/titles/head";
import { type MediaType, titleQuery } from "@/features/titles/queries";
import { TitleLayout } from "@/features/titles/title-pages";
import { ApiRequestError } from "@/lib/errors";

/** A layout: the title page and the season page render inside it (defect W1). */
export const Route = createFileRoute("/title/$type/$tmdbId")({
	loader: async ({ context, params }) => {
		const { type } = params;
		const id = Number(params.tmdbId);
		if ((type !== "movie" && type !== "tv") || !/^[1-9]\d{0,9}$/.test(params.tmdbId)) {
			throw notFound();
		}
		try {
			return await context.queryClient.ensureQueryData(titleQuery(type, id));
		} catch (error) {
			if (error instanceof ApiRequestError && error.code === "NOT_FOUND") throw notFound();
			// The page shows the failure and offers a retry.
			return null;
		}
	},
	head: ({ loaderData }) => titleHead(loaderData),
	component: function Title() {
		const { type, tmdbId } = Route.useParams();
		return (
			<TitleLayout type={type as MediaType} id={Number(tmdbId)}>
				<Outlet />
			</TitleLayout>
		);
	},
});
