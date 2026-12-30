import type { MediaType } from "../catalog/types";

export type Offer = "stream" | "rent" | "buy";

export type SeasonSummary = {
	number: number;
	name: string;
	episodeCount: number;
	airDate: string | null;
};

/** What a source says about one title, shaped like the `titles` row it becomes. */
export type TitleDetails = {
	mediaType: MediaType;
	externalId: number;
	isAnime: boolean;
	name: string;
	originalName: string;
	overview: string;
	posterPath: string | null;
	/** Textless, chosen for a full stage; never assumed from the default image. */
	backdropPath: string | null;
	/** The next textless backdrop. */
	stillPath: string | null;
	releaseDate: string | null;
	runtimeMin: number | null;
	genres: number[];
	seasonCount: number | null;
	episodeCount: number | null;
	upstreamStatus: string | null;
	seasons: SeasonSummary[];
};

export type EpisodeDetails = {
	number: number;
	name: string;
	airDate: string | null;
	runtimeMin: number | null;
};

export type ProviderDetails = {
	offer: Offer;
	providerId: number;
	name: string;
	logoPath: string | null;
};

export type TitleSource = {
	source: "tmdb" | "fixture";
	title(mediaType: MediaType, id: number): Promise<TitleDetails>;
	season(id: number, number: number): Promise<EpisodeDetails[]>;
	providers(
		mediaType: MediaType,
		id: number,
		region: string,
	): Promise<{ link: string | null; providers: ProviderDetails[] }>;
};

export type TitleView = {
	id: string;
	source: "tmdb" | "fixture";
	mediaType: MediaType;
	tmdbId: number;
	/** The stored details expired and could not be fetched again. */
	unavailable: boolean;
	isAnime: boolean;
	name: string;
	originalName: string;
	overview: string;
	poster: string | null;
	backdrop: string | null;
	still: string | null;
	releaseDate: string | null;
	runtime: number | null;
	genres: number[];
	status: string | null;
	seasonCount: number | null;
	episodeCount: number | null;
	seasons: SeasonSummary[];
};

export type SeasonView = {
	number: number;
	name: string;
	unavailable: boolean;
	episodes: {
		number: number;
		name: string;
		airDate: string | null;
		runtime: number | null;
		aired: boolean;
	}[];
};

export type ProvidersView = {
	region: string;
	link: string | null;
	providers: { offer: Offer; id: number; name: string }[];
};
