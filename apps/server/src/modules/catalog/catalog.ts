/** `CATALOG_MODE` picks one source for the whole server; they are never mixed. */
import { fixtureDetails } from "../titles/fixtures";
import { fixtureTitles } from "./fixture-titles";
import { createLiveCatalog } from "./live";
import { unavailable } from "./tmdb-client";
import type { BrowseQuery, Catalog, CatalogTitle, CatalogType } from "./types";

const pageSize = 24;

const ofType = (type: CatalogType | "all") => (title: CatalogTitle) =>
	type === "all" || (type === "anime" ? title.isAnime : title.mediaType === type);

function paged(items: CatalogTitle[], page: number) {
	return {
		items: items.slice((page - 1) * pageSize, page * pageSize),
		page,
		totalPages: Math.ceil(items.length / pageSize),
		source: "fixture" as const,
	};
}

const newest = (a: CatalogTitle, b: CatalogTitle) =>
	(b.releaseDate ?? "").localeCompare(a.releaseDate ?? "");

const fixtures: Catalog = {
	state: "fixtures",
	details: fixtureDetails,
	trending: async (type) => paged(fixtureTitles.filter(ofType(type)).slice(0, 12), 1),
	async browse({ type, genre, year, sort, page }: BrowseQuery) {
		const items = fixtureTitles
			.filter(ofType(type))
			.filter((title) => !genre || title.genres.includes(genre))
			.filter((title) => !year || title.releaseDate?.startsWith(`${year}-`));
		// Samples have no votes: "rating" keeps the hand-written order, like "popular".
		return paged(sort === "newest" ? items.toSorted(newest) : items, page);
	},
	async search({ q, type, page }) {
		const needle = q.toLowerCase();
		return paged(
			fixtureTitles
				.filter(ofType(type))
				.filter((title) => title.name.toLowerCase().includes(needle)),
			page,
		);
	},
};

const refuse = async () => {
	throw unavailable();
};
/** Live mode without a key: the server runs and says so. It never falls back to samples. */
const down: Catalog = {
	state: "down",
	// Stored TMDB rows are still served; anything that needs a fetch is refused.
	details: { source: "tmdb", title: refuse, season: refuse, providers: refuse },
	trending: refuse,
	browse: refuse,
	search: refuse,
};

type Options = {
	mode: "live" | "fixtures";
	apiKey?: string;
	apiUrl?: string;
	timeoutMs?: number;
	now?: () => number;
	log: (entry: Record<string, unknown>) => void;
};

export function createCatalog({
	mode,
	apiKey,
	apiUrl = "https://api.themoviedb.org/3",
	timeoutMs = 5000,
	now = Date.now,
	log,
}: Options): Catalog {
	if (mode === "fixtures") return fixtures;
	const key = apiKey?.trim();
	return key ? createLiveCatalog({ apiKey: key, apiUrl, timeoutMs, now, log }) : down;
}
