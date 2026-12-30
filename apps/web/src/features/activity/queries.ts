import type { Scope } from "@nocturne/server/activity";
import { infiniteQueryOptions } from "@tanstack/react-query";

import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

export const activityKeys = { feed: (scope: Scope) => ["activity", scope] as const };

export const activityQuery = (scope: Scope) =>
	infiniteQueryOptions({
		queryKey: activityKeys.feed(scope),
		queryFn: ({ pageParam, signal }) =>
			unwrap(
				getApi().api.activity.get({
					query: { scope, ...(pageParam && { cursor: pageParam }) },
					fetch: { signal },
				}),
			),
		initialPageParam: "",
		getNextPageParam: (page) => page.nextCursor ?? undefined,
		retry: false,
	});
