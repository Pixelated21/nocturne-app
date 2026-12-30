import type { Choice, ImportStatus, MatchState, OnConflict } from "@nocturne/server/imports";
import { infiniteQueryOptions, mutationOptions, type QueryClient, queryOptions } from "@tanstack/react-query";
import { toast } from "sonner";

import { trackingKeys } from "@/features/tracking/queries";
import { getApi } from "@/lib/api";
import { ApiRequestError, unwrap } from "@/lib/errors";

export const importKeys = {
	all: ["imports"] as const,
	latest: ["imports", "latest"] as const,
	job: (id: string) => ["imports", "job", id] as const,
	items: (id: string, state?: MatchState) => ["imports", "items", id, state ?? "all"] as const,
};

/** Still changing without the person doing anything. */
export const isWorking = (status?: ImportStatus) => status === "uploaded" || status === "matching";

export const latestImportQuery = () =>
	queryOptions({
		queryKey: importKeys.latest,
		queryFn: ({ signal }) => unwrap(getApi().api.imports.get({ fetch: { signal } })),
		retry: false,
	});

export const importQuery = (id: string) =>
	queryOptions({
		queryKey: importKeys.job(id),
		queryFn: ({ signal }) => unwrap(getApi().api.imports({ id }).get({ fetch: { signal } })),
		retry: false,
		refetchInterval: (query) => (isWorking(query.state.data?.status) ? 1000 : false),
	});

export const importItemsQuery = (id: string, state?: MatchState) =>
	infiniteQueryOptions({
		queryKey: importKeys.items(id, state),
		queryFn: ({ pageParam, signal }) =>
			unwrap(
				getApi()
					.api.imports({ id })
					.items.get({ query: { state, cursor: pageParam }, fetch: { signal } }),
			),
		initialPageParam: 0,
		getNextPageParam: (page) => (page.nextCursor ? Number(page.nextCursor) : undefined),
		retry: false,
	});

/** A form with a file, sent as it is: the route reads the body itself. */
export const uploadMutation = (queryClient: QueryClient) =>
	mutationOptions({
		mutationFn: async (file: File) => {
			const body = new FormData();
			// AniList's download is the only JSON; the server says so if a file is not what it seems.
			body.set("source", file.name.toLowerCase().endsWith(".json") ? "anilist" : "letterboxd");
			body.set("file", file);
			const response = await fetch("/api/imports", { method: "POST", body });
			const answer = await response.json().catch(() => null);
			if (response.ok) return answer as { id: string };
			throw new ApiRequestError(
				response.status,
				answer?.error?.code ?? "INTERNAL",
				answer?.error?.message ?? "Something went wrong.",
				undefined,
				answer?.error?.retryAfter,
			);
		},
		onSuccess: () => queryClient.invalidateQueries({ queryKey: importKeys.all }),
	});

/** The demo cannot upload: it imports the file the server brings. */
export const sampleImportMutation = (queryClient: QueryClient) =>
	mutationOptions({
		mutationFn: () => unwrap(getApi().api.imports.post({ sample: true })),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: importKeys.all }),
	});

const refresh = (queryClient: QueryClient) => () => queryClient.invalidateQueries({ queryKey: importKeys.all });
const failed = (title: string) => (error: Error) => {
	toast.error(title, { description: error.message });
};

export const chooseMutation = (queryClient: QueryClient, id: string) =>
	mutationOptions({
		scope: { id: `import:${id}` },
		mutationFn: ({ rowNo, choice }: { rowNo: number; choice: Choice }) =>
			unwrap(getApi().api.imports({ id }).items({ rowNo }).patch(choice)),
		onError: failed("Not saved"),
		onSettled: refresh(queryClient),
	});

export const applyMutation = (queryClient: QueryClient, id: string) =>
	mutationOptions({
		scope: { id: `import:${id}` },
		mutationFn: (onConflict: OnConflict) => unwrap(getApi().api.imports({ id }).apply.post({ onConflict })),
		onError: failed("Not applied"),
		onSettled: () =>
			Promise.all([
				refresh(queryClient)(),
				queryClient.invalidateQueries({ queryKey: trackingKeys.library }),
				queryClient.invalidateQueries({ queryKey: ["tracking"] }),
			]),
	});

export const cancelMutation = (queryClient: QueryClient, id: string) =>
	mutationOptions({
		mutationFn: () => unwrap(getApi().api.imports({ id }).cancel.post()),
		onError: failed("Not cancelled"),
		onSettled: refresh(queryClient),
	});
