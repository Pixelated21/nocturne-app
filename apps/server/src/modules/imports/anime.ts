/**
 * Season-aware placing of AniList progress (ARCHITECTURE.md §11.2). AniList has
 * one entry per season; TMDB has one series with seasons. A season is never
 * guessed: without one from the map, a hand-picked series of several seasons
 * gets no episodes.
 */
import { ApiError } from "../../http/errors";
import type { Titles } from "../titles/service";
import type { Status } from "../tracking/rules";
import type { ImportRow, Placement } from "./types";

type Source = {
	title: (type: "tv", id: number) => Promise<Pick<Awaited<ReturnType<Titles["title"]>>, "seasons">>;
	season: (id: number, number: number) => Promise<Pick<Awaited<ReturnType<Titles["season"]>>, "episodes">>;
};

type Progress = {
	progress: number;
	status: Status;
	/** The map's season and offset; null for a series picked by hand. A map entry without a season counts from the start. */
	target: { s?: number; o?: number } | null;
};

export async function placeProgress(
	titles: Source,
	tmdbId: number,
	{ progress, status, target }: Progress,
): Promise<Placement> {
	const { seasons } = await titles.title("tv", tmdbId);
	const regular = seasons.filter((s) => s.number > 0).sort((a, b) => a.number - b.number);
	const place: Placement = {
		marks: [],
		showEpisodes: regular.reduce((sum, s) => sum + s.episodeCount, 0),
		unknownSeason: false,
	};
	const completed = status === "completed";
	if (!progress && !completed) return place;

	const start = target ? (target.s ?? regular[0]?.number) : regular.length === 1 ? regular[0]?.number : undefined;
	if (start === undefined) return { ...place, unknownSeason: true };
	// Season 0 is the specials: what does not fit there belongs to no other season.
	const numbers = start === 0 ? [0] : regular.map((s) => s.number).filter((n) => n >= start);
	// Finished, with no count: the season the entry stands for, or everything.
	const onlyOne = !progress && target?.s !== undefined;
	let skip = target?.o ?? 0;
	let left = progress || Number.POSITIVE_INFINITY;

	for (const number of onlyOne ? [start] : numbers) {
		if (!seasons.some((s) => s.number === number)) continue;
		const found = await titles.season(tmdbId, number).catch((error) => {
			if (error instanceof ApiError && error.code === "NOT_FOUND") return null;
			throw error;
		});
		// Its episodes belong to no other season, so nothing more is placed.
		if (!found) break;
		const { episodes } = found;
		const after = episodes.slice(skip);
		skip = Math.max(0, skip - episodes.length);
		const take = after.filter((e) => e.aired).slice(0, left);
		const first = take[0];
		const last = take.at(-1);
		if (first && last) place.marks.push([number, first.number, last.number]);
		left -= take.length;
		// Nothing is marked past an episode that has not aired.
		if (left <= 0 || after.some((e) => !e.aired)) break;
	}
	return place;
}

const later = (a: ImportRow, b: ImportRow) => {
	const at = ({ anime }: ImportRow) => {
		const target = anime?.tmdb && "tv" in anime.tmdb ? anime.tmdb : undefined;
		return (target?.s ?? 1) * 100_000 + (target?.o ?? 0);
	};
	return at(b) - at(a);
};

const isSpecial = ({ anime }: ImportRow) => !!anime?.tmdb && "tv" in anime.tmdb && anime.tmdb.s === 0;

function showStatus(rows: ImportRow[], marks: Placement["marks"]): Status {
	const has = (status: Status) => rows.some((row) => row.status === status);
	const firm = (["watching", "on_hold", "dropped"] as const).find(has);
	if (firm) return firm;
	if (!has("completed")) return "want";
	const places = rows.map((row) => row.anime?.place);
	const showEpisodes = places.find((place) => place)?.showEpisodes;
	const seen = new Set(
		marks.flatMap(([season, from, to]) =>
			season > 0 ? Array.from({ length: to - from + 1 }, (_, i) => `${season}:${from + i}`) : [],
		),
	);
	const unplaceable = !showEpisodes || places.some((place) => place?.unknownSeason);
	const all = unplaceable ? rows.every((row) => row.status === "completed") : seen.size >= showEpisodes;
	return all ? "completed" : "watching";
}

/** The entries of a file that are one title here: one tracking row and its episodes. */
export function mergeRows(rows: ImportRow[]) {
	const [head] = rows as [ImportRow, ...ImportRow[]];
	if (!head.anime) {
		const { status, rating, review, completedOn } = head;
		return { status, rating, review, completedOn, startedOn: null, marks: [] as Placement["marks"] };
	}
	const marks = rows
		.flatMap((row) => row.anime?.place?.marks ?? [])
		.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const isShow = !!head.anime?.place;
	// Specials speak for the series only when the file has nothing else of it.
	const main = rows.filter((row) => !isSpecial(row));
	const spoken = [...(main.length ? main : rows)].sort(later);
	const status = isShow ? showStatus(spoken, marks) : head.status;
	const dates = (pick: (row: ImportRow) => string | null | undefined) =>
		spoken.map(pick).filter((date): date is string => !!date).sort();
	return {
		status,
		rating: spoken.find((row) => row.rating !== null)?.rating ?? null,
		review: spoken.find((row) => row.review)?.review ?? null,
		completedOn: status === "completed" ? (dates((row) => row.completedOn).at(-1) ?? null) : null,
		startedOn: dates((row) => row.anime?.startedOn)[0] ?? null,
		marks,
	};
}
