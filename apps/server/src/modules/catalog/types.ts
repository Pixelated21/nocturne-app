import type { TitleSource } from "../titles/types";

export type MediaType = "movie" | "tv";
/** Anime is a category across films and series, not a media type. */
export type CatalogType = MediaType | "anime";
export type SearchType = CatalogType | "all";
export type BrowseSort = "popular" | "newest" | "rating";

export type CatalogTitle = {
	source: "tmdb" | "fixture";
	mediaType: MediaType;
	/** Unique only together with `source` and `mediaType`: films and series are numbered apart. */
	id: number;
	name: string;
	originalName: string;
	overview: string;
	poster: string | null;
	/** 16:9 artwork for small frames and stills. A full stage asks for the title instead. */
	backdrop: string | null;
	releaseDate: string | null;
	genres: number[];
	originalLanguage: string;
	isAnime: boolean;
};

export type CatalogPage = {
	items: CatalogTitle[];
	page: number;
	totalPages: number;
	source: "tmdb" | "fixture";
};

export type BrowseQuery = {
	type: CatalogType;
	genre?: number;
	year?: number;
	sort: BrowseSort;
	page: number;
};

export type SearchQuery = { q: string; type: SearchType; page: number };

export type Catalog = {
	/** Title, season and provider reads from the same source. */
	details: TitleSource;
	state: "live" | "fixtures" | "down";
	trending(type: CatalogType): Promise<CatalogPage>;
	browse(query: BrowseQuery): Promise<CatalogPage>;
	search(query: SearchQuery): Promise<CatalogPage>;
};

export const animationGenre = 16;

/** ARCHITECTURE.md section 6.2: animation whose original language is Japanese. */
export const isAnime = (genres: number[], originalLanguage: string) =>
	genres.includes(animationGenre) && originalLanguage === "ja";
