import type { ReviewPage } from "@nocturne/server/reviews";
import { infiniteQueryOptions, mutationOptions, type QueryClient } from "@tanstack/react-query";

import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

export const reviewKeys = {
	title: (titleId: string) => ["reviews", titleId] as const,
};

export const reviewsQuery = (titleId: string) =>
	infiniteQueryOptions({
		queryKey: reviewKeys.title(titleId),
		queryFn: ({ pageParam, signal }): Promise<ReviewPage> =>
			unwrap(
				getApi()
					.api.titles({ titleId })
					.reviews.get({
						query: pageParam ? { cursor: pageParam } : {},
						fetch: { signal },
					}),
			),
		initialPageParam: "",
		getNextPageParam: (page) => page.nextCursor ?? undefined,
		retry: false,
	});

export const saveReviewMutation = (queryClient: QueryClient, titleId: string) =>
	mutationOptions({
		mutationFn: (review: { body: string; containsSpoilers: boolean }) =>
			unwrap(getApi().api.titles({ titleId }).review.put(review)),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: reviewKeys.title(titleId) }),
	});

export const deleteReviewMutation = (queryClient: QueryClient, titleId: string) =>
	mutationOptions({
		mutationFn: () => unwrap(getApi().api.titles({ titleId }).review.delete()),
		// A review already gone is refetched too, so the screen matches the server.
		onSettled: () => queryClient.invalidateQueries({ queryKey: reviewKeys.title(titleId) }),
	});
