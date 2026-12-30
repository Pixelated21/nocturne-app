import type { Relation } from "@nocturne/server/friends";
import { mutationOptions, type QueryClient, queryOptions } from "@tanstack/react-query";
import { toast } from "sonner";

import { profileKeys } from "@/features/profile/queries";
import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

/** One root: any change to a relationship can show on every one of these. */
export const peopleKeys = {
	all: ["people"] as const,
	friends: ["people", "friends"] as const,
	requests: ["people", "requests"] as const,
	search: (q: string) => ["people", "search", q] as const,
	card: (handle: string) => ["people", "card", handle] as const,
};

export const friendsQuery = () =>
	queryOptions({
		queryKey: peopleKeys.friends,
		queryFn: ({ signal }) => unwrap(getApi().api.friends.get({ fetch: { signal } })),
		retry: false,
	});

export const requestsQuery = () =>
	queryOptions({
		queryKey: peopleKeys.requests,
		queryFn: ({ signal }) => unwrap(getApi().api.friends.requests.get({ fetch: { signal } })),
		retry: false,
	});

export const searchPeopleQuery = (q: string) =>
	queryOptions({
		queryKey: peopleKeys.search(q),
		queryFn: ({ signal }) =>
			unwrap(getApi().api.people.search.get({ query: { q }, fetch: { signal } })),
		retry: false,
	});

export const personQuery = (handle: string) =>
	queryOptions({
		queryKey: peopleKeys.card(handle),
		queryFn: ({ signal }) => unwrap(getApi().api.people({ handle }).get({ fetch: { signal } })),
		retry: false,
	});

export type FriendAction = "add" | "accept" | "dismiss" | "unfriend" | "block" | "unblock";

/** What the caller may do about somebody they stand in this relation to. */
export const actionsFor: Record<Relation, FriendAction[]> = {
	self: [],
	none: ["add", "block"],
	outgoing: ["dismiss", "block"],
	incoming: ["accept", "dismiss", "block"],
	friends: ["unfriend", "block"],
	blocked: ["unblock"],
};

/** Nobody reads the answer: the screens refetch. */
function send(action: FriendAction, { id, handle }: { id: string; handle: string }): Promise<unknown> {
	const api = getApi().api;
	switch (action) {
		case "add":
			return unwrap(api.friends.requests.post({ handle }));
		case "accept":
			return unwrap(api.friends.requests({ userId: id }).accept.post());
		case "dismiss":
			return unwrap(api.friends.requests({ userId: id }).delete());
		case "unfriend":
			return unwrap(api.friends({ userId: id }).delete());
		case "block":
			return unwrap(api.blocks({ userId: id }).put());
		case "unblock":
			return unwrap(api.blocks({ userId: id }).delete());
	}
}

export const friendMutation = (queryClient: QueryClient) =>
	mutationOptions({
		mutationFn: ({ action, person }: { action: FriendAction; person: { id: string; handle: string } }) =>
			send(action, person),
		onError: (error) => toast.error("Not done", { description: error.message }),
		// Also after a refusal: the other person may have changed things first.
		onSettled: () =>
			Promise.all([
				queryClient.invalidateQueries({ queryKey: peopleKeys.all }),
				// Declining or blocking also removes a notification.
				queryClient.invalidateQueries({ queryKey: profileKeys.me }),
			]),
	});
