import { infiniteQueryOptions, keepPreviousData, queryOptions } from "@tanstack/react-query";

import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

export type CatalogType = "movie" | "tv" | "anime";
export type SearchType = CatalogType | "all";
export type BrowseParams = {
	type: CatalogType;
	genre?: number;
	year?: number;
	sort?: "newest" | "rating";
	page?: number;
};
export type SearchParams = { q: string; type?: SearchType; page?: number };

export const catalogKeys = {
	mode: ["catalog", "mode"] as const,
	trending: (type: CatalogType) => ["catalog", "trending", type] as const,
	browse: (params: BrowseParams) => ["catalog", "browse", params] as const,
	search: (params: SearchParams) => ["catalog", "search", params] as const,
};

/** A failure is shown at once with a retry button; the server already retried. */
const shared = { retry: false, staleTime: 60_000 } as const;

export const catalogModeQuery = () =>
	queryOptions({
		queryKey: catalogKeys.mode,
		queryFn: () => unwrap(getApi().api.ready.get()),
		select: (ready) => ready.catalog,
		staleTime: Number.POSITIVE_INFINITY,
	});

export const trendingQuery = (type: CatalogType) =>
	queryOptions({
		...shared,
		queryKey: catalogKeys.trending(type),
		queryFn: ({ signal }) =>
			unwrap(getApi().api.catalog.trending.get({ query: { type }, fetch: { signal } })),
	});

/** `page` in the address is where the list starts; "Load more" adds to it. */
export const browseQuery = (params: BrowseParams) =>
	infiniteQueryOptions({
		...shared,
		queryKey: catalogKeys.browse(params),
		queryFn: ({ pageParam, signal }) =>
			unwrap(getApi().api.catalog.browse.get({ query: { ...params, page: pageParam }, fetch: { signal } })),
		initialPageParam: params.page ?? 1,
		getNextPageParam: (last) => (last.page < Math.min(last.totalPages, 500) ? last.page + 1 : undefined),
	});

/** Each search has its own key, so a slow old answer can never replace a newer one. */
export const searchQuery = (params: SearchParams) =>
	queryOptions({
		...shared,
		queryKey: catalogKeys.search(params),
		queryFn: ({ signal }) =>
			unwrap(getApi().api.catalog.search.get({ query: params, fetch: { signal } })),
		// Typing keeps the last results on screen instead of flashing a skeleton.
		placeholderData: keepPreviousData,
	});
