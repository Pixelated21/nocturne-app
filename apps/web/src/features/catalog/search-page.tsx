import { Field } from "@nocturne/ui/components/field";
import { FilterTabs } from "@nocturne/ui/components/filter-tabs";
import { StateBlock } from "@nocturne/ui/components/states";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { HrefLink, withSearch } from "@/components/href-link";
import { Page } from "@/components/pages";

import { searchQuery, type SearchType } from "./queries";
import { CatalogResults } from "./results";

export type SearchSearch = { q?: string; type?: Exclude<SearchType, "all">; page?: number };

export const searchSearch = (search: Record<string, unknown>): SearchSearch => ({
	// The router reads `?q=2001` as a number.
	q: ["string", "number", "boolean"].includes(typeof search.q)
		? String(search.q).slice(0, 100) || undefined
		: undefined,
	type:
		search.type === "movie" || search.type === "tv" || search.type === "anime"
			? search.type
			: undefined,
	page:
		typeof search.page === "number" && Number.isInteger(search.page) && search.page > 1
			? Math.min(search.page, 500)
			: undefined,
});

const types = [
	["all", "All"],
	["movie", "Films"],
	["tv", "Series"],
	["anime", "Anime"],
] as const;

export function SearchPage({ search }: { search: SearchSearch }) {
	const router = useRouter();
	const q = search.q?.trim() ?? "";
	const [text, setText] = useState(q);
	// The last query this box and the URL agreed on.
	const agreed = useRef(q);
	const href = (change: SearchSearch) =>
		withSearch("/search", { ...search, page: undefined, ...change });

	// Back and forward change the URL: the box follows.
	useEffect(() => {
		if (q !== agreed.current) {
			agreed.current = q;
			setText(q);
		}
	}, [q]);

	// Typing replaces the history entry, so Back does not step through letters.
	useEffect(() => {
		const next = text.trim();
		if (next === agreed.current) return;
		const timer = setTimeout(() => {
			// A link may already have left: replacing now would pull the reader back.
			if (router.history.location.pathname !== "/search") return;
			agreed.current = next;
			router.history.replace(href({ q: next }));
		}, 300);
		return () => clearTimeout(timer);
	}, [text]);

	const ready = q.length >= 2;
	const query = useQuery({
		...searchQuery({ q, type: search.type, page: search.page }),
		enabled: ready,
	});

	return (
		<Page>
			<h1 className="mb-5 text-3xl md:text-5xl">Search</h1>
			<form
				role="search"
				// Until the page is live the browser submits the form itself, so the query must be in it.
				action="/search"
				className="mb-4 max-w-xl"
				onSubmit={(event) => {
					event.preventDefault();
					// Read the box, not the state: it may hold text typed before the page was live.
					const next = String(new FormData(event.currentTarget).get("q") ?? "").trim();
					if (next === agreed.current) return;
					setText(next);
					agreed.current = next;
					router.history.push(href({ q: next }));
				}}
			>
				<Field
					id="q"
					name="q"
					type="search"
					label="Title"
					className="h-14 text-lg md:text-lg"
					maxLength={100}
					value={text}
					onChange={(event) => setText(event.target.value)}
					hint="Results update as you type."
				/>
				{search.type ? <input type="hidden" name="type" value={search.type} /> : null}
			</form>
			<div className="mb-6">
				<FilterTabs
					label="Type"
					linkAs={HrefLink}
					current={search.type ?? "all"}
					items={types.map(([key, label]) => ({
						key,
						label,
						href: href({ type: key === "all" ? undefined : key }),
					}))}
				/>
			</div>
			{ready ? (
				<CatalogResults
					query={query}
					pageHref={(page) => href({ page: page > 1 ? page : undefined })}
				/>
			) : (
				<StateBlock kind="info" label="Search" title="Find a film, series or anime">
					Type at least 2 characters.
				</StateBlock>
			)}
		</Page>
	);
}
