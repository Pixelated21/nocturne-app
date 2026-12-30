import type { ListDetail } from "@nocturne/server/lists";
import { mutationOptions, type QueryClient, queryOptions } from "@tanstack/react-query";
import { toast } from "sonner";

import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

export const listKeys = {
	all: ["lists"] as const,
	summaries: (titleId?: string) => ["lists", "summaries", titleId ?? ""] as const,
	detail: (id: string) => ["lists", "detail", id] as const,
	shared: (token: string) => ["shared-list", token] as const,
};

export const listsQuery = (titleId?: string) =>
	queryOptions({
		queryKey: listKeys.summaries(titleId),
		queryFn: ({ signal }) =>
			unwrap(getApi().api.lists.get({ query: titleId ? { titleId } : {}, fetch: { signal } })),
		retry: false,
	});

export const listQuery = (id: string) =>
	queryOptions({
		queryKey: listKeys.detail(id),
		queryFn: ({ signal }) => unwrap(getApi().api.lists({ id }).get({ fetch: { signal } })),
		retry: false,
	});

export const sharedListQuery = (token: string) =>
	queryOptions({
		queryKey: listKeys.shared(token),
		queryFn: ({ signal }) =>
			unwrap(getApi().api["shared-lists"]({ token }).get({ fetch: { signal } })),
		retry: false,
	});

export const createListMutation = (queryClient: QueryClient) =>
	mutationOptions({
		mutationFn: async ({ addTitle, ...input }: { name: string; description: string; addTitle?: string }) => {
			const list = await unwrap(getApi().api.lists.post(input));
			if (!addTitle) return list;
			// The list exists either way, so a failed add is said, not thrown.
			return unwrap(getApi().api.lists({ id: list.id }).items({ titleId: addTitle }).put()).catch(
				(error: Error) => {
					toast.error("List created, but the title was not added", { description: error.message });
					return list;
				},
			);
		},
		onSuccess: (list) => {
			queryClient.setQueryData(listKeys.detail(list.id), list);
			return queryClient.invalidateQueries({ queryKey: listKeys.all });
		},
	});

export type ListChange =
	| { update: { name: string; description: string } }
	| { add: string }
	| { removeItem: string }
	| { order: string[] }
	| { share: boolean };

function send(id: string, change: ListChange) {
	const list = getApi().api.lists({ id });
	if ("update" in change) return unwrap(list.patch(change.update));
	if ("add" in change) return unwrap(list.items({ titleId: change.add }).put());
	if ("removeItem" in change) return unwrap(list.items({ titleId: change.removeItem }).delete());
	if ("order" in change) return unwrap(list.order.put({ titleIds: change.order }));
	return unwrap(change.share ? list.share.post() : list.share.delete());
}

/** One list's changes go one at a time, so an older answer cannot land last. */
export const listMutation = (queryClient: QueryClient, id: string) => {
	const queryKey = listKeys.detail(id);
	const mutationKey = ["list", id];
	return mutationOptions({
		mutationKey,
		scope: { id: `list:${id}` },
		mutationFn: (change: ListChange) => send(id, change),
		onMutate: async (change) => {
			if (!("order" in change)) return;
			await queryClient.cancelQueries({ queryKey });
			queryClient.setQueryData<ListDetail>(queryKey, (list) => {
				if (!list) return list;
				const byId = new Map(list.items.map((item) => [item.titleId, item]));
				return { ...list, items: change.order.flatMap((titleId) => byId.get(titleId) ?? []) };
			});
		},
		onSuccess: (list) => {
			// A later change is still waiting: its guess is newer than this answer.
			if (queryClient.isMutating({ mutationKey }) === 1) queryClient.setQueryData(queryKey, list);
		},
		onError: (error) => toast.error("Not saved", { description: error.message }),
		// After a refusal (a stale order is 409) the screen reloads what is there.
		onSettled: (_list, error) =>
			queryClient.invalidateQueries({ queryKey: error ? listKeys.all : ["lists", "summaries"] }),
	});
};

export const deleteListMutation = (queryClient: QueryClient, id: string) =>
	mutationOptions({
		mutationFn: () => unwrap(getApi().api.lists({ id }).delete()),
		onSuccess: () => {
			queryClient.removeQueries({ queryKey: listKeys.detail(id) });
			return queryClient.invalidateQueries({ queryKey: ["lists", "summaries"] });
		},
		onError: (error) => toast.error("Not deleted", { description: error.message }),
	});
