import type { Status } from "../tracking/types";

export type Scope = "friends" | "me";

export type ActivityItem = {
	id: string;
	type: "tracked" | "review" | "list";
	handle: string;
	createdAt: string;
	/** Null for a list, and for a title whose details are gone. */
	title: { mediaType: "movie" | "tv"; tmdbId: number; name: string; poster: string | null } | null;
	list: { name: string } | null;
	action?: "status" | "rating" | "episodes";
	status?: Status;
	rating?: number | null;
	season?: number;
	episode?: number;
	count?: number;
};

export type ActivityPage = { items: ActivityItem[]; nextCursor: string | null };
