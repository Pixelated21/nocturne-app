/** The catalogue backed by TMDB. It reads only; nothing here touches the database. */
import { liveTitles } from "../titles/live";
import { createTmdbClient, type TmdbOptions } from "./tmdb-client";
import {
	animationGenre,
	type BrowseQuery,
	type Catalog,
	type CatalogTitle,
	type CatalogType,
	isAnime,
	type MediaType,
	type SearchQuery,
} from "./types";

const images = "https://image.tmdb.org/t/p/w342";
const wide = "https://image.tmdb.org/t/p/w780";
const hour = 3_600_000;
const tenMinutes = 600_000;

type Row = Record<string, unknown>;
type Page = { items: CatalogTitle[]; page: number; totalPages: number };

const text = (value: unknown) => (typeof value === "string" ? value : "");

function title(row: Row, mediaType: MediaType): CatalogTitle | null {
	const id = row.id;
	const name = text(mediaType === "movie" ? row.title : row.name);
	if (row.adult === true || typeof id !== "number" || !Number.isSafeInteger(id) || !name) {
		return null;
	}
	const genres = Array.isArray(row.genre_ids)
		? row.genre_ids.filter((g): g is number => typeof g === "number")
		: [];
	const originalLanguage = text(row.original_language);
	const poster = text(row.poster_path);
	const backdrop = text(row.backdrop_path);
	return {
		source: "tmdb",
		mediaType,
		id,
		name,
		originalName: text(mediaType === "movie" ? row.original_title : row.original_name) || name,
		overview: text(row.overview),
		poster: /^\/[\w.-]+$/.test(poster) ? `${images}${poster}` : null,
		backdrop: /^\/[\w.-]+$/.test(backdrop) ? `${wide}${backdrop}` : null,
		releaseDate: text(mediaType === "movie" ? row.release_date : row.first_air_date) || null,
		genres,
		originalLanguage,
		isAnime: isAnime(genres, originalLanguage),
	};
}

/** `type` is fixed by the endpoint, or read from each row of a mixed search. */
const readPage = (type: MediaType | "mixed") => (body: unknown) => {
	const { page, total_pages, results } = (body ?? {}) as Row;
	if (typeof page !== "number" || typeof total_pages !== "number" || !Array.isArray(results)) {
		throw new Error("unexpected shape");
	}
	const items = (results as Row[]).flatMap((row) => {
		const mediaType = type === "mixed" ? row.media_type : type;
		if (mediaType !== "movie" && mediaType !== "tv") return [];
		return title(row, mediaType) ?? [];
	});
	// TMDB refuses pages past 500.
	return { items, page, totalPages: Math.min(total_pages, 500) } satisfies Page;
};

/** Films and series each keep their own order; the two lists are interleaved. */
function merge(films: Page, series: Page, page: number): Page {
	const items: CatalogTitle[] = [];
	for (let i = 0; i < Math.max(films.items.length, series.items.length); i++) {
		for (const list of [films, series]) {
			const item = list.items[i];
			if (item?.isAnime) items.push(item);
		}
	}
	return {
		items,
		page,
		totalPages: Math.max(films.totalPages, series.totalPages),
	};
}

const sorts = {
	popular: { movie: "popularity.desc", tv: "popularity.desc" },
	newest: { movie: "primary_release_date.desc", tv: "first_air_date.desc" },
	rating: { movie: "vote_average.desc", tv: "vote_average.desc" },
};

export function createLiveCatalog(options: TmdbOptions): Catalog {
	const get = createTmdbClient(options);
	const base = { include_adult: "false", language: "en-US" };
	const source = "tmdb" as const;

	const discover = (type: MediaType, { type: wanted, genre, year, sort, page }: BrowseQuery) => {
		const genres = [...(wanted === "anime" ? [animationGenre] : []), ...(genre ? [genre] : [])];
		const today = new Date(options.now()).toISOString().slice(0, 10);
		const dated = type === "movie" ? "primary_release_date.lte" : "first_air_date.lte";
		return get(
			`/discover/${type}`,
			{
				...base,
				page: String(page),
				sort_by: sorts[sort][type],
				...(genres.length && { with_genres: [...new Set(genres)].join(",") }),
				...(wanted === "anime" && { with_original_language: "ja" }),
				...(year && {
					[type === "movie" ? "primary_release_year" : "first_air_date_year"]: String(year),
				}),
				// Without these, "newest" is unreleased entries and "rating" single votes.
				...(sort === "newest" && { [dated]: today }),
				...(sort === "rating" && { "vote_count.gte": "100" }),
			},
			hour,
			readPage(type),
		);
	};

	const find = (type: MediaType | "multi", { q, page }: SearchQuery) =>
		get(
			`/search/${type}`,
			{ ...base, query: q, page: String(page) },
			tenMinutes,
			readPage(type === "multi" ? "mixed" : type),
		);

	const browse = async (query: BrowseQuery) => {
		if (query.type !== "anime") return { ...(await discover(query.type, query)), source };
		const [films, series] = await Promise.all([discover("movie", query), discover("tv", query)]);
		return { ...merge(films, series, query.page), source };
	};

	return {
		state: "live",
		details: liveTitles(get),
		browse,
		async trending(type: CatalogType) {
			// TMDB's trending list cannot be filtered, so anime uses its popular discover lists.
			if (type === "anime") return browse({ type, sort: "popular", page: 1 });
			const page = await get(`/trending/${type}/week`, { language: "en-US" }, hour, readPage(type));
			return { ...page, source };
		},
		async search(query: SearchQuery) {
			if (query.type === "anime") {
				const [films, series] = await Promise.all([find("movie", query), find("tv", query)]);
				return { ...merge(films, series, query.page), source };
			}
			return {
				...(await find(query.type === "all" ? "multi" : query.type, query)),
				source,
			};
		},
	};
}
