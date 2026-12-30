import type { CatalogPage } from "@nocturne/server/catalog";
import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { minutes } from "@nocturne/ui/lib/wait";
import { PosterGrid, type TitleSummary } from "@nocturne/ui/components/poster";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";

import { HrefLink } from "@/components/href-link";
import { ApiRequestError } from "@/lib/errors";
import { useWait } from "@/lib/use-wait";

export const toSummary = (title: CatalogPage["items"][number]): TitleSummary => ({
	id: `${title.mediaType}-${title.id}`,
	name: title.name,
	meta: [
		title.isAnime ? "Anime" : title.mediaType === "movie" ? "Film" : "Series",
		title.releaseDate?.slice(0, 4),
	]
		.filter(Boolean)
		.join(", "),
	poster: title.poster,
	href: `/title/${title.mediaType}/${title.id}`,
});

export function CatalogError({
	error,
	retry,
	heading,
}: {
	error: unknown;
	retry: () => void;
	/** `h1` when the failure is the whole page. */
	heading?: "h1";
}) {
	const wait = useWait(error);
	return (
		<StateBlock
			heading={heading}
			kind="error"
			label="Unavailable"
			title="The catalogue did not respond"
			actions={
				<Button disabled={wait > 0} onClick={retry}>
					{wait > 0 ? `Try again in ${minutes(wait)}` : "Try again"}
				</Button>
			}
		>
			{error instanceof ApiRequestError && error.code === "RATE_LIMITED"
				? "Too many requests from here. Wait a moment."
				: "Your library is safe. Search and browsing are unavailable right now."}
		</StateBlock>
	);
}

type Query = {
	data: CatalogPage | undefined;
	error: unknown;
	isError: boolean;
	isFetching: boolean;
	refetch: () => unknown;
};

/** Loading, failure, nothing found and results with paging. */
export function CatalogResults({
	query,
	pageHref,
}: {
	query: Query;
	pageHref: (page: number) => string;
}) {
	const { data, error, isError, isFetching, refetch } = query;
	// A retry in flight shows the skeleton again, not the old failure.
	if (isError && !isFetching) return <CatalogError error={error} retry={() => void refetch()} />;
	if (!data) return <RailSkeleton />;

	const { items, page, totalPages } = data;
	const link = (to: number, label: string) => (
		<HrefLink href={pageHref(to)} className={buttonVariants({ variant: "secondary" })}>
			{label}
		</HrefLink>
	);
	return (
		<>
			{items.length ? (
				<PosterGrid titles={items.map(toSummary)} linkAs={HrefLink} />
			) : (
				<StateBlock
					kind="empty"
					label="No results"
					title="Nothing found"
					actions={page > 1 ? link(1, "Go to the first page") : undefined}
				>
					{page < totalPages
						? "Nothing on this page matches. Try the next one."
						: "Check the spelling, or try fewer words or filters."}
				</StateBlock>
			)}
			{totalPages > 1 && page <= totalPages ? (
				<nav aria-label="Pages" className="mt-6 flex flex-wrap items-center gap-3">
					{page > 1 ? link(page - 1, "Previous") : null}
					<p className="text-sm font-semibold">
						Page {page} of {totalPages}
					</p>
					{page < totalPages ? link(page + 1, "Next") : null}
				</nav>
			) : null}
		</>
	);
}

/** Browse: one growing grid. Loading more keeps the reader's place. */
export function BrowseResults({
	query,
	firstHref,
}: {
	query: {
		data: { pages: CatalogPage[] } | undefined;
		error: unknown;
		isError: boolean;
		isFetching: boolean;
		isFetchingNextPage: boolean;
		isFetchNextPageError: boolean;
		hasNextPage: boolean;
		refetch: () => unknown;
		fetchNextPage: () => unknown;
	};
	firstHref: string;
}) {
	const { data, error, isError, isFetching, refetch, fetchNextPage } = query;
	if (!data) {
		return isError && !isFetching ? <CatalogError error={error} retry={() => void refetch()} /> : <RailSkeleton />;
	}
	// A title can move between upstream pages while somebody is reading.
	const items = [...new Map(data.pages.flatMap((page) => page.items).map((t) => [toSummary(t).id, toSummary(t)])).values()];
	return (
		<>
			{items.length ? (
				<PosterGrid titles={items} linkAs={HrefLink} />
			) : (
				<StateBlock
					kind="empty"
					label="No results"
					title="Nothing found"
					actions={
						(data.pages[0]?.page ?? 1) > 1 ? (
							<HrefLink href={firstHref} className={buttonVariants({ variant: "secondary" })}>
								Go to the first page
							</HrefLink>
						) : undefined
					}
				>
					Try fewer filters.
				</StateBlock>
			)}
			{query.isFetchNextPageError && !query.isFetchingNextPage ? (
				<div className="mt-6">
					<CatalogError error={error} retry={() => void fetchNextPage()} />
				</div>
			) : query.hasNextPage ? (
				<Button variant="secondary" className="mt-6" disabled={query.isFetchingNextPage} onClick={() => void fetchNextPage()}>
					{query.isFetchingNextPage ? "Loading" : "Load more"}
				</Button>
			) : null}
		</>
	);
}
