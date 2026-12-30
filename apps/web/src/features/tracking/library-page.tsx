import type { LibraryItem, LibrarySort, LibraryType } from "@nocturne/server/tracking";
import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { SelectField } from "@nocturne/ui/components/field";
import { FilterTabs } from "@nocturne/ui/components/filter-tabs";
import { LibraryRows } from "@nocturne/ui/components/library";
import { PosterGrid } from "@nocturne/ui/components/poster";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { Tag } from "@nocturne/ui/components/tag";
import { statusLabels } from "@nocturne/ui/components/status-labels";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { HrefLink } from "@/components/href-link";
import { Page } from "@/components/pages";

import { countsQuery, type LibraryFilters, libraryQuery } from "./queries";

const types = [
	{ key: "all", label: "All" },
	{ key: "movie", label: "Films" },
	{ key: "tv", label: "Series" },
	{ key: "anime", label: "Anime" },
] as const;

const sorts: Record<LibrarySort, string> = {
	updated: "Recently changed",
	name: "Name",
	rating: "Your rating",
	released: "Release date",
};

const oneOf = <T extends string>(value: unknown, known: Record<T, unknown>) =>
	typeof value === "string" && Object.hasOwn(known, value) ? (value as T) : undefined;

/** The URL holds the filters; anything unknown in it falls back to the default. */
export const libraryFilters = (search: Record<string, unknown>): Partial<LibraryFilters> & { view?: "list" } => ({
	status: oneOf(search.status, statusLabels),
	type: oneOf<LibraryType>(search.type, { movie: 1, tv: 1, anime: 1 }),
	sort: oneOf(search.sort, sorts),
	view: search.view === "list" ? ("list" as const) : undefined,
});

type View = "list" | undefined;

function href({ status, type, sort }: LibraryFilters, view: View) {
	const query = new URLSearchParams({ status, ...(type && { type }), sort, ...(view && { view }) });
	return `/library?${query}`;
}

const summary = (item: LibraryItem) => ({
	id: item.titleId,
	name: item.unavailable ? "Details unavailable" : item.name,
	meta: [item.releaseDate?.slice(0, 4), item.rating && `${item.rating}/10`]
		.filter(Boolean)
		.join(", "),
	poster: item.poster,
	href: `/title/${item.mediaType}/${item.tmdbId}`,
});

const row = (item: LibraryItem) => ({
	...summary(item),
	year: item.releaseDate?.slice(0, 4),
	type: item.mediaType === "tv" ? "Series" : "Film",
	rating: item.rating ? `${item.rating}/10` : undefined,
	progress: item.mediaType === "tv" && item.total ? { value: item.watched ?? 0, total: item.total } : undefined,
});

/** Runs of titles under their first letter; the server has already sorted them. */
function byLetter(items: LibraryItem[]) {
	const groups: { letter: string; items: LibraryItem[] }[] = [];
	for (const item of items) {
		const first = summary(item).name.charAt(0).toLocaleUpperCase();
		const letter = /\p{L}/u.test(first) ? first : "#";
		const last = groups.at(-1);
		if (last?.letter === letter) last.items.push(item);
		else groups.push({ letter, items: [item] });
	}
	return groups;
}

export function LibraryPage({
	filters,
	view,
	onSort,
}: {
	view?: "list";
	filters: LibraryFilters;
	onSort: (sort: LibrarySort) => void;
}) {
	const { data: counts } = useQuery(countsQuery(filters.type));
	const list = useInfiniteQuery(libraryQuery(filters));
	const items = list.data?.pages.flatMap((page) => page.items) ?? [];
	const byId = new Map(items.map((item) => [item.titleId, item]));
	const label = statusLabels[filters.status];

	return (
		<Page>
			<div className="mb-5 flex flex-wrap items-end justify-between gap-3">
				<h1 className="text-3xl md:text-5xl">Library</h1>
				<HrefLink href="/lists" className={buttonVariants({ variant: "secondary" })}>
					Your lists
				</HrefLink>
			</div>
			<div className="mb-6 space-y-3 bg-background md:sticky md:top-0 md:z-10 md:py-3">
				<FilterTabs
					linkAs={HrefLink}
					label="Status"
					current={filters.status}
					items={Object.entries(statusLabels).map(([key, name]) => ({
						key,
						label: name,
						count: counts?.[key as keyof typeof statusLabels],
						href: href({ ...filters, status: key as keyof typeof statusLabels }, view),
					}))}
				/>
				<div className="flex flex-wrap items-end justify-between gap-3">
					<FilterTabs
						linkAs={HrefLink}
						label="Type"
						current={filters.type ?? "all"}
						items={types.map((t) => ({
							...t,
							href: href({ ...filters, type: t.key === "all" ? undefined : t.key }, view),
						}))}
					/>
					<FilterTabs
						linkAs={HrefLink}
						label="View"
						current={view ?? "grid"}
						items={[
							{ key: "grid", label: "Grid", href: href(filters, undefined) },
							{ key: "list", label: "List", href: href(filters, "list") },
						]}
					/>
					<SelectField
						id="library-sort"
						label="Sort by"
						value={filters.sort}
						onChange={(event) => onSort(event.target.value as LibrarySort)}
					>
						{Object.entries(sorts).map(([value, name]) => (
							<option key={value} value={value}>
								{name}
							</option>
						))}
					</SelectField>
				</div>
			</div>
			{list.isError && !items.length ? (
				<StateBlock
					kind="error"
					label="Error"
					title="Your library did not load"
					actions={<Button onClick={() => void list.refetch()}>Try again</Button>}
				>
					Nothing you tracked is lost.
				</StateBlock>
			) : list.isPending ? (
				<RailSkeleton label="Loading your library" />
			) : items.length ? (
				<>
					{(filters.sort === "name" ? byLetter(items) : [{ letter: "", items }]).map((group) => (
						<section key={group.letter} className="mb-6">
							{group.letter ? <h2 className="mb-2 text-xl">{group.letter}</h2> : null}
							{view === "list" ? (
								<LibraryRows linkAs={HrefLink} rows={group.items.map(row)} />
							) : (
								<PosterGrid
									linkAs={HrefLink}
									titles={group.items.map(summary)}
									flag={(t) => {
										const item = byId.get(t.id);
										return item?.mediaType === "tv" && item.total ? (
											<Tag>
												{item.watched} of {item.total}
											</Tag>
										) : null;
									}}
								/>
							)}
						</section>
					))}
					{list.hasNextPage ? (
						<Button
							variant="secondary"
							className="mt-6"
							disabled={list.isFetchingNextPage}
							onClick={() => void list.fetchNextPage()}
						>
							{list.isFetchingNextPage ? "Loading" : "Load more"}
						</Button>
					) : null}
				</>
			) : (
				<StateBlock
					kind="empty"
					label="Empty"
					title={`Nothing in ${label} yet`}
					actions={
						<HrefLink href="/discover" className={buttonVariants()}>
							Browse trending
						</HrefLink>
					}
				>
					{filters.type
						? "No title of this type has this status."
						: "Titles you give this status show up here."}
				</StateBlock>
			)}
		</Page>
	);
}
