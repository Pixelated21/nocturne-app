import {
	infiniteQueryOptions,
	mutationOptions,
	type QueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";

import { profileKeys } from "@/features/profile/queries";
import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

export const notificationKeys = { list: ["notifications"] as const };

/** How the badge and the list stay current without a live connection. */
export const freshness = {
	refetchInterval: 60_000,
	refetchOnWindowFocus: "always",
} as const;

export const notificationsQuery = () =>
	infiniteQueryOptions({
		queryKey: notificationKeys.list,
		queryFn: ({ pageParam, signal }) =>
			unwrap(
				getApi().api.notifications.get({
					query: pageParam ? { cursor: pageParam } : {},
					fetch: { signal },
				}),
			),
		initialPageParam: "",
		getNextPageParam: (page) => page.nextCursor ?? undefined,
		retry: false,
		...freshness,
	});

export const markReadMutation = (queryClient: QueryClient) =>
	mutationOptions({
		mutationFn: (which: { all: true } | { ids: string[] }) =>
			unwrap(getApi().api.notifications.read.post(which)),
		onError: (error) => toast.error("Not marked as read", { description: error.message }),
		onSettled: () =>
			Promise.all([
				queryClient.invalidateQueries({ queryKey: notificationKeys.list }),
				// The badge is part of the profile.
				queryClient.invalidateQueries({ queryKey: profileKeys.me }),
			]),
	});
