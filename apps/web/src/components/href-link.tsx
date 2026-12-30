import { useRouter } from "@tanstack/react-router";
import type * as React from "react";

/** A router link for an already built URL, query string included. */
export function HrefLink({ href = "", onClick, ...props }: React.ComponentProps<"a">) {
	const router = useRouter();
	return (
		<a
			{...props}
			href={href}
			onClick={(event) => {
				onClick?.(event);
				const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
				if (event.defaultPrevented || event.button !== 0 || modified) return;
				event.preventDefault();
				router.history.push(href);
			}}
		/>
	);
}

/** `/path?a=1`, leaving out everything that is not set. */
export function withSearch(path: string, search: Record<string, string | number | undefined>) {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(search)) {
		if (value !== undefined && value !== "") params.set(key, String(value));
	}
	const query = params.toString();
	return query ? `${path}?${query}` : path;
}
