import type { PartyVisibility } from "@nocturne/server/parties";
import { infiniteQueryOptions, mutationOptions, type QueryClient, queryOptions } from "@tanstack/react-query";
import { toast } from "sonner";

import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

export const partyKeys = {
	all: ["parties"] as const,
	list: ["parties", "list"] as const,
	room: (id: string) => ["parties", "room", id] as const,
};

export const partiesQuery = () =>
	infiniteQueryOptions({
		queryKey: partyKeys.list,
		queryFn: ({ pageParam, signal }) =>
			unwrap(getApi().api.parties.get({ query: pageParam ? { cursor: pageParam } : {}, fetch: { signal } })),
		initialPageParam: "",
		getNextPageParam: (page) => page.nextCursor ?? undefined,
		retry: false,
		refetchOnWindowFocus: "always",
	});

export const partyQuery = (id: string) =>
	queryOptions({
		queryKey: partyKeys.room(id),
		queryFn: ({ signal }) => unwrap(getApi().api.parties({ id }).get({ fetch: { signal } })),
		retry: false,
		// Members hear of changes over the socket; somebody at the door has to ask.
		refetchInterval: (query) => (query.state.data?.member === false ? 5000 : false),
		refetchOnWindowFocus: "always",
	});

/** Asked fresh each time: relay credentials, when there are any, run out. */
export const iceServers = (id: string) => unwrap(getApi().api.parties({ id }).ice.post());

const settle = (queryClient: QueryClient) => () => queryClient.invalidateQueries({ queryKey: partyKeys.all });

type NewParty = { name: string; visibility: PartyVisibility; maxSize: number };

export const createPartyMutation = (queryClient: QueryClient) =>
	mutationOptions({
		mutationFn: (body: NewParty) => unwrap(getApi().api.parties.post(body)),
		onSettled: settle(queryClient),
	});

export const joinPartyMutation = (queryClient: QueryClient) =>
	mutationOptions({
		mutationFn: (body: { code: string } | { partyId: string }) => unwrap(getApi().api.parties.join.post(body)),
		onSettled: settle(queryClient),
	});

export type PartyAction =
	| { do: "update"; changes: Partial<NewParty> & { locked?: boolean } }
	| { do: "end" | "leave" | "rotate" }
	| { do: "remove"; userId: string }
	| { do: "mute"; userId: string; muted: boolean }
	| { do: "invite"; userId: string };

function send(id: string, action: PartyAction): Promise<unknown> {
	const party = getApi().api.parties({ id });
	switch (action.do) {
		case "update":
			return unwrap(party.patch(action.changes));
		case "end":
			return unwrap(party.end.post());
		case "leave":
			return unwrap(party.leave.post());
		case "rotate":
			return unwrap(party["rotate-code"].post());
		case "remove":
			return unwrap(party.members({ userId: action.userId }).remove.post());
		case "mute":
			return unwrap(party.members({ userId: action.userId }).mute.post({ muted: action.muted }));
		case "invite":
			return unwrap(party.invites.post({ userId: action.userId }));
	}
}

export const partyMutation = (queryClient: QueryClient, id: string) =>
	mutationOptions({
		mutationFn: (action: PartyAction) => send(id, action),
		onError: (error) => toast.error("Not done", { description: error.message }),
		onSettled: settle(queryClient),
	});
