import type { MediaType } from "../catalog/types";

export type ListItem = {
	titleId: string;
	mediaType: MediaType;
	tmdbId: number;
	name: string;
	poster: string | null;
	releaseDate: string | null;
	unavailable: boolean;
};

export type ListSummary = {
	id: string;
	name: string;
	count: number;
	/** The first four posters, in list order; null where a title has none. */
	posters: (string | null)[];
	shared: boolean;
	/** Whether the title asked about is already on this list. */
	hasTitle: boolean;
};

export type ListDetail = {
	id: string;
	name: string;
	description: string;
	shareToken: string | null;
	items: ListItem[];
};

/** What anyone with the link sees. The owner is a handle and nothing else. */
export type SharedList = { handle: string; name: string; description: string; items: ListItem[] };
