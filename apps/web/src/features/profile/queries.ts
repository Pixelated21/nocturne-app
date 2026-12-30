import { mutationOptions, type QueryClient, queryOptions } from "@tanstack/react-query";

import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

export const profileKeys = { me: ["me"] as const };

export const meQuery = () =>
	queryOptions({
		queryKey: profileKeys.me,
		queryFn: () => unwrap(getApi().api.me.get()),
		retry: false,
	});

type ProfilePatch = Parameters<ReturnType<typeof getApi>["api"]["me"]["profile"]["patch"]>[0];

export const saveProfileMutation = (queryClient: QueryClient) =>
	mutationOptions({
		mutationFn: (body: ProfilePatch) => unwrap(getApi().api.me.profile.patch(body)),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: profileKeys.me }),
	});
