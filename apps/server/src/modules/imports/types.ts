import type { Status } from "../tracking/rules";

/** Where the bundled map sends one AniList series. `s` is the TMDB season, `o` the episodes before it. */
export type AnimeTarget = { tv: number; s?: number; o?: number } | { movie: number[] };

/** The episodes a row will mark, worked out when its title is chosen. */
export type Placement = {
	/** [season, first episode, last episode] */
	marks: [number, number, number][];
	/** Episodes in the show's regular seasons, to know when all of it is seen. */
	showEpisodes: number;
	/** The file has progress, but nothing says which season it belongs to. */
	unknownSeason: boolean;
};

export type AnimeRow = {
	id: number;
	/** Episodes watched, as AniList counts them: within this entry. */
	progress: number;
	startedOn: string | null;
	tmdb?: AnimeTarget;
	place?: Placement | null;
};

/** One film or anime entry from an uploaded file, as kept until the job is finished. */
export type ImportRow = {
	name: string;
	year: number | null;
	uri: string | null;
	status: Status;
	/** 1..10. */
	rating: number | null;
	/** yyyy-mm-dd */
	completedOn: string | null;
	/** Plain text. */
	review: string | null;
	/** Only on rows of an AniList file. */
	anime?: AnimeRow;
};

export const importStatuses = [
	"uploaded",
	"matching",
	"review",
	"applying",
	"done",
	"failed",
	"cancelled",
] as const;
export type ImportStatus = (typeof importStatuses)[number];

export const matchStates = ["pending", "matched", "ambiguous", "unmatched", "skipped"] as const;
export type MatchState = (typeof matchStates)[number];

export type ImportCandidate = {
	titleId: string;
	name: string;
	year: number | null;
	posterUrl: string | null;
	/** Stored for anime, where a film and a series can both be meant. */
	mediaType?: "movie" | "tv";
	tmdbId?: number;
	/** What can tell two films of one name and year apart. */
	releaseDate?: string | null;
	runtime?: number | null;
};

export type MatchResult = {
	state: Exclude<MatchState, "pending">;
	titleId: string | null;
	candidates: ImportCandidate[];
	/** AniList rows matched to a title: where the progress goes. */
	place?: Placement | null;
};

/** Finds the title for one row. Throwing leaves the row pending for another try. */
export type Matcher = (row: ImportRow) => Promise<MatchResult>;

export type ImportJob = {
	id: string;
	source: "letterboxd" | "anilist";
	status: ImportStatus;
	/** `added`, `updated` and `unchanged` say what Apply did with the matched rows. */
	counts: Record<MatchState, number> & {
		total: number;
		ignoredRows: number;
		added: number;
		updated: number;
		unchanged: number;
		/** AniList only: manga left out, and entries joined with another season of one show. */
		manga?: number;
		merged?: number;
	};
	errorCode: string | null;
	createdAt: string;
	finishedAt: string | null;
};

export type OnConflict = "keep" | "replace";
export type Choice = { skip: true } | { titleId: string } | { tmdbId: number; type?: "movie" | "tv" };

export type ImportItem = {
	rowNo: number;
	row: ImportRow;
	matchState: MatchState;
	titleId: string | null;
	candidates: ImportCandidate[];
};
