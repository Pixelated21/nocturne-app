import { createFileRoute, notFound } from "@tanstack/react-router";

import { sharedListQuery } from "@/features/lists/queries";
import { SharedListPage } from "@/features/lists/shared-page";
import { ApiRequestError } from "@/lib/errors";

export const Route = createFileRoute("/l/$token")({
	loader: async ({ context, params }) => {
		try {
			// Always asked again: a link that was turned off must stop working at once.
			return await context.queryClient.fetchQuery({ ...sharedListQuery(params.token), staleTime: 0 });
		} catch (error) {
			if (error instanceof ApiRequestError && error.code === "NOT_FOUND") throw notFound();
			// The page shows the failure and offers a retry.
			return null;
		}
	},
	head: ({ loaderData }) => ({
		meta: [
			{ title: `${loaderData?.name ?? "Shared list"} · Nocturne` },
			{ name: "robots", content: "noindex" },
		],
	}),
	component: function Shared() {
		const { token } = Route.useParams();
		return <SharedListPage token={token} />;
	},
});
