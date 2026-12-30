import { queryOptions } from "@tanstack/react-query";

import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

export type MediaType = "movie" | "tv";

export const titleKeys = {
	title: (type: MediaType, id: number) => ["title", type, id] as const,
	providers: (type: MediaType, id: number) => ["title", type, id, "providers"] as const,
	season: (id: number, season: number) => ["title", "tv", id, "season", season] as const,
};

const shared = { retry: false, staleTime: 60_000 } as const;
const titles = (type: MediaType, id: number) =>
	getApi().api.catalog.titles({ type })({ tmdbId: id });

export const titleQuery = (type: MediaType, id: number) =>
	queryOptions({
		...shared,
		queryKey: titleKeys.title(type, id),
		queryFn: ({ signal }) => unwrap(titles(type, id).get({ fetch: { signal } })),
	});

export const providersQuery = (type: MediaType, id: number) =>
	queryOptions({
		...shared,
		queryKey: titleKeys.providers(type, id),
		queryFn: ({ signal }) => unwrap(titles(type, id).providers.get({ fetch: { signal } })),
	});

export const seasonQuery = (id: number, season: number) =>
	queryOptions({
		...shared,
		queryKey: titleKeys.season(id, season),
		queryFn: ({ signal }) =>
			unwrap(titles("tv", id).seasons({ season }).get({ fetch: { signal } })),
	});
