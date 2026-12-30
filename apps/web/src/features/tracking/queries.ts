import type { LibrarySort, LibraryType, Status, TrackingView } from "@nocturne/server/tracking";
import { statusLabels } from "@nocturne/ui/components/status-labels";
import {
	infiniteQueryOptions,
	mutationOptions,
	type QueryClient,
	queryOptions,
} from "@tanstack/react-query";
import { toast } from "sonner";

import { reviewKeys } from "@/features/reviews/queries";
import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

export type LibraryFilters = { status: Status; type?: LibraryType; sort: LibrarySort };

export const trackingKeys = {
	title: (titleId: string) => ["tracking", titleId] as const,
	library: ["library"] as const,
	list: (filters: LibraryFilters) => ["library", "list", filters] as const,
	counts: (type?: LibraryType) => ["library", "counts", type ?? "all"] as const,
	continue: ["library", "continue"] as const,
};

export const trackingQuery = (titleId: string) =>
	queryOptions({
		queryKey: trackingKeys.title(titleId),
		queryFn: ({ signal }) =>
			unwrap(getApi().api.tracking({ titleId }).get({ fetch: { signal } })),
		retry: false,
	});

export const libraryQuery = (filters: LibraryFilters) =>
	infiniteQueryOptions({
		queryKey: trackingKeys.list(filters),
		queryFn: ({ pageParam, signal }) =>
			unwrap(
				getApi().api.library.get({
					query: { ...filters, ...(pageParam && { cursor: pageParam }) },
					fetch: { signal },
				}),
			),
		initialPageParam: "",
		getNextPageParam: (page) => page.nextCursor ?? undefined,
		retry: false,
	});

export const countsQuery = (type?: LibraryType) =>
	queryOptions({
		queryKey: trackingKeys.counts(type),
		queryFn: ({ signal }) =>
			unwrap(getApi().api.library.counts.get({ query: { type }, fetch: { signal } })),
		retry: false,
	});

export const continueQuery = () =>
	queryOptions({
		queryKey: trackingKeys.continue,
		queryFn: ({ signal }) =>
			unwrap(getApi().api.library.continue.get({ fetch: { signal } })),
		retry: false,
	});

export type TrackingChange =
	| { set: { status?: Status; rating?: number | null; ifNew?: true } }
	| { season: number; episodes: number[]; watched: boolean }
	| { upTo: { season: number; episode: number } }
	| { remove: true };

/** What the screen shows while the save is on its way. */
function expected(view: TrackingView, change: TrackingChange): TrackingView {
	if ("remove" in change) return { tracking: null, watched: {}, offerCompletion: false };
	const tracking = view.tracking ?? {
		status: "want" as const,
		rating: null,
		notes: null,
		startedOn: null,
		completedOn: null,
	};
	if ("set" in change) {
		const { ifNew, ...set } = change.set;
		return ifNew && view.tracking ? view : { ...view, tracking: { ...tracking, ...set } };
	}
	const season = "upTo" in change ? change.upTo.season : change.season;
	const numbers =
		"upTo" in change
			? Array.from({ length: change.upTo.episode }, (_, i) => i + 1)
			: change.episodes;
	const seen = new Set(view.watched[season]);
	const watched = "upTo" in change || change.watched;
	for (const number of numbers) {
		if (watched) seen.add(number);
		else seen.delete(number);
	}
	return {
		...view,
		tracking:
			watched && tracking.status === "want" ? { ...tracking, status: "watching" } : view.tracking,
		watched: { ...view.watched, [season]: [...seen] },
	};
}

function send(titleId: string, change: TrackingChange) {
	const api = getApi().api.tracking({ titleId });
	if ("remove" in change) return unwrap(api.delete());
	if ("set" in change) return unwrap(api.put(change.set));
	return unwrap(api.episodes.put(change));
}

/** A failed save puts the screen back and says so. */
export const trackingMutation = (queryClient: QueryClient, titleId: string) => {
	const queryKey = trackingKeys.title(titleId);
	return mutationOptions({
		mutationFn: (change: TrackingChange) => send(titleId, change),
		// One save at a time per title, so an older answer cannot land last.
		scope: { id: `tracking:${titleId}` },
		onMutate: async (change) => {
			await queryClient.cancelQueries({ queryKey });
			const before = queryClient.getQueryData<TrackingView>(queryKey);
			if (before) queryClient.setQueryData(queryKey, expected(before, change));
			return { before };
		},
		onError: (error, _change, context) => {
			if (context?.before) queryClient.setQueryData(queryKey, context.before);
			toast.error("Not saved", { description: error.message });
		},
		onSuccess: (view, change) => {
			queryClient.setQueryData(queryKey, view);
			const status = view.tracking?.status;
			if ("set" in change && change.set.ifNew && status && status !== change.set.status) {
				toast.info("Already in your library", { description: `It is marked ${statusLabels[status]}.` });
			}
		},
		onSettled: () =>
			Promise.all([
				queryClient.invalidateQueries({ queryKey }),
				queryClient.invalidateQueries({ queryKey: trackingKeys.library }),
				// A review shows its author's current rating.
				queryClient.invalidateQueries({ queryKey: reviewKeys.title(titleId) }),
			]),
	});
};
