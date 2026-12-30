import type { MediaType } from "../catalog/types";
import type { Status, Tracking } from "./rules";

export type { Status, Tracking };

export type TrackingView = {
	tracking: Tracking | null;
	/** Watched episode numbers by season number. */
	watched: Record<string, number[]>;
	offerCompletion: boolean;
};

export type LibraryType = "movie" | "tv" | "anime";
export type LibrarySort = "updated" | "name" | "rating" | "released";

export type LibraryItem = {
	titleId: string;
	mediaType: MediaType;
	tmdbId: number;
	isAnime: boolean;
	name: string;
	poster: string | null;
	backdrop: string | null;
	releaseDate: string | null;
	unavailable: boolean;
	status: Status;
	rating: number | null;
	/** Watched episodes, specials excluded. */
	watched: number;
	total: number | null;
};

export type ContinueItem = LibraryItem & {
	next: { season: number; episode: number; name: string; runtime: number | null };
};
