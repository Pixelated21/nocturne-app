import { SelectField } from "@nocturne/ui/components/field";
import { FilterTabs } from "@nocturne/ui/components/filter-tabs";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { HrefLink, withSearch } from "@/components/href-link";
import { Page } from "@/components/pages";

import { type BrowseParams, browseQuery, type CatalogType } from "./queries";
import { BrowseResults } from "./results";

export type BrowseSearch = Omit<BrowseParams, "type">;

const whole = (value: unknown, min: number, max: number) =>
	typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
		? value
		: undefined;

/** A hand-edited URL loses the bad value instead of failing. */
export const browseSearch = (search: Record<string, unknown>): BrowseSearch => ({
	genre: whole(search.genre, 1, 100_000),
	year: whole(search.year, 1900, 2100),
	sort: search.sort === "newest" || search.sort === "rating" ? search.sort : undefined,
	page: whole(search.page, 2, 500),
});

// TMDB genre ids; films and series have different lists.
const genres: Record<CatalogType, [number, string][]> = {
	movie: [
		[28, "Action"],
		[12, "Adventure"],
		[16, "Animation"],
		[35, "Comedy"],
		[80, "Crime"],
		[18, "Drama"],
		[27, "Horror"],
		[9648, "Mystery"],
		[10749, "Romance"],
		[878, "Science fiction"],
		[53, "Thriller"],
	],
	tv: [
		[10759, "Action and adventure"],
		[16, "Animation"],
		[35, "Comedy"],
		[80, "Crime"],
		[18, "Drama"],
		[10751, "Family"],
		[9648, "Mystery"],
		[10765, "Science fiction and fantasy"],
	],
	// Only the ids that films and series share.
	anime: [
		[35, "Comedy"],
		[80, "Crime"],
		[18, "Drama"],
		[10751, "Family"],
		[9648, "Mystery"],
	],
};

const pages = {
	movie: { title: "Films", path: "/movies" },
	tv: { title: "Series", path: "/series" },
	anime: { title: "Anime", path: "/anime" },
};

export function BrowsePage({ type, search }: { type: CatalogType; search: BrowseSearch }) {
	const router = useRouter();
	const { title, path } = pages[type];
	const query = useInfiniteQuery(browseQuery({ type, ...search }));
	const href = (change: BrowseSearch) =>
		withSearch(path, { ...search, page: undefined, ...change });
	const year = new Date().getFullYear();

	return (
		<Page>
			<h1 className="mb-5 text-3xl md:text-5xl">{title}</h1>
			<div className="mb-6 flex flex-wrap items-end gap-3">
				<FilterTabs
					label="Sort"
					linkAs={HrefLink}
					current={search.sort ?? "popular"}
					items={[
						{ key: "popular", label: "Popular", href: href({ sort: undefined }) },
						{ key: "newest", label: "Newest", href: href({ sort: "newest" }) },
						{ key: "rating", label: "Top rated", href: href({ sort: "rating" }) },
					]}
				/>
				<SelectField
					id="genre"
					label="Genre"
					value={search.genre ?? ""}
					onChange={(event) =>
						router.history.push(href({ genre: Number(event.target.value) || undefined }))
					}
				>
					<option value="">All genres</option>
					{genres[type].map(([id, name]) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
				</SelectField>
				<SelectField
					id="year"
					label="Year"
					value={search.year ?? ""}
					onChange={(event) =>
						router.history.push(href({ year: Number(event.target.value) || undefined }))
					}
				>
					<option value="">Any year</option>
					{Array.from({ length: 50 }, (_, i) => year - i).map((value) => (
						<option key={value} value={value}>
							{value}
						</option>
					))}
				</SelectField>
			</div>
			<BrowseResults query={query} firstHref={href({})} />
		</Page>
	);
}
