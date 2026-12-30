import { queryOptions } from "@tanstack/react-query";

import { getApi } from "@/lib/api";
import { unwrap } from "@/lib/errors";

/**
 * Pattern for every feature: a key factory, then `queryOptions` / `mutationOptions`
 * factories whose functions go through `unwrap`. Mutations invalidate with the
 * same keys.
 */
export const healthKeys = { all: ["health"] as const };

export const healthQuery = () =>
	queryOptions({
		queryKey: healthKeys.all,
		queryFn: () => unwrap(getApi().api.health.get()),
	});
