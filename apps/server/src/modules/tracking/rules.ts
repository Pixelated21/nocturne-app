/** The status rules of ARCHITECTURE.md section 4, with no database in them. */
export const statuses = ["want", "watching", "completed", "on_hold", "dropped"] as const;
export type Status = (typeof statuses)[number];

export type Tracking = {
	status: Status;
	rating: number | null;
	notes: string | null;
	startedOn: string | null;
	completedOn: string | null;
};

/** What the person sent, or `watched` for "an episode was marked". */
export type Change = {
	status?: Status;
	rating?: number | null;
	notes?: string | null;
	watched?: boolean;
	/** What a rating alone says about a title that was not tracked. */
	ratedAs?: Status;
};

export function applyTracking(current: Tracking | null, change: Change, today: string) {
	const before = current ?? {
		status: "want" as const,
		rating: null,
		notes: null,
		startedOn: null,
		completedOn: null,
	};
	const starting = change.watched === true && before.status === "want";
	// Somebody who rates a title has seen it: it is not something they "want to watch".
	const rated = !current && typeof change.rating === "number" ? change.ratedAs : undefined;
	const status = change.status ?? rated ?? (starting ? "watching" : before.status);
	const next: Tracking = {
		status,
		rating: change.rating === undefined ? before.rating : change.rating,
		notes: change.notes === undefined ? before.notes : change.notes,
		startedOn: before.startedOn ?? (status === "watching" ? today : null),
		completedOn: status === "completed" ? (before.completedOn ?? today) : null,
	};
	return { next, fillAired: status === "completed" && current?.status !== "completed" };
}

/** An ended show watched to its last episode is offered completion, never forced into it. */
export function offersCompletion(
	status: Status,
	show: { upstreamStatus: string | null; episodeCount: number | null; watched: number },
) {
	return (
		status !== "completed" &&
		(show.upstreamStatus === "Ended" || show.upstreamStatus === "Canceled") &&
		!!show.episodeCount &&
		show.watched >= show.episodeCount
	);
}
