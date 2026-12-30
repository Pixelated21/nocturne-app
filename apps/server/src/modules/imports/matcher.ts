/**
 * Matching one row of an uploaded file (ARCHITECTURE.md §11.2). A Letterboxd
 * film: one exact normalised name within a year is matched, several are
 * ambiguous, none is unmatched. An AniList entry: what the bundled map says.
 * Nothing is guessed.
 */
import { ApiError } from "../../http/errors";
import type { Catalog, MediaType } from "../catalog/types";
import type { Titles } from "../titles/service";
import { placeProgress } from "./anime";
import type { ImportCandidate, ImportRow, Matcher, MatchResult } from "./types";

const maxCandidates = 5;

type Found = { id: number; name: string; originalName: string; releaseDate: string | null };
type Source = {
	search: (name: string) => Promise<Found[]>;
	/** The stored title for a search result, or null when it cannot be shown. */
	load: (id: number) => Promise<ImportCandidate | null>;
};

const normalise = (name: string) => {
	const plain = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("&", "and");
	// A name of punctuation only is compared as it is.
	return plain.replace(/[^\p{L}\p{N}]/gu, "") || plain;
};

export function createMatcher({ search, load }: Source): Matcher {
	return async ({ name, year }) => {
		const wanted = normalise(name);
		const close = (found: Found) =>
			year === null ||
			(!!found.releaseDate && Math.abs(Number(found.releaseDate.slice(0, 4)) - year) <= 1);
		const exact = (await search(name))
			.filter((f) => [f.name, f.originalName].some((n) => normalise(n) === wanted) && close(f))
			.slice(0, maxCandidates);
		const candidates: ImportCandidate[] = [];
		// One at a time: a large file must not burst the upstream.
		for (const film of exact) {
			const candidate = await load(film.id);
			if (candidate) candidates.push(candidate);
		}
		const only = candidates.length === 1 ? candidates[0] : undefined;
		const state = only ? "matched" : candidates.length ? "ambiguous" : "unmatched";
		return { state, titleId: only?.titleId ?? null, candidates };
	};
}

/** A stored title as a candidate. Null when the source no longer has it. */
export async function titleCandidate(titles: Titles, type: MediaType, id: number): Promise<ImportCandidate | null> {
	try {
		const found = await titles.title(type, id);
		if (found.unavailable) return null;
		const year = found.releaseDate ? Number(found.releaseDate.slice(0, 4)) : null;
		const { releaseDate, runtime } = found;
		return { titleId: found.id, name: found.name, year, posterUrl: found.poster, releaseDate, runtime };
	} catch (error) {
		if (error instanceof ApiError && error.code === "NOT_FOUND") return null;
		throw error;
	}
}

async function matchAnime(titles: Titles, row: ImportRow & Required<Pick<ImportRow, "anime">>): Promise<MatchResult> {
	const { tmdb, progress } = row.anime;
	const type = tmdb && "tv" in tmdb ? "tv" : "movie";
	const ids = !tmdb ? [] : "tv" in tmdb ? [tmdb.tv] : tmdb.movie.slice(0, maxCandidates);
	const candidates: ImportCandidate[] = [];
	for (const tmdbId of ids) {
		const found = await titleCandidate(titles, type, tmdbId);
		if (found) candidates.push({ ...found, mediaType: type, tmdbId });
	}
	const only = candidates.length === 1 ? candidates[0] : undefined;
	const state = only ? "matched" : candidates.length ? "ambiguous" : "unmatched";
	const place =
		only && tmdb && "tv" in tmdb
			? await placeProgress(titles, tmdb.tv, { progress, status: row.status, target: tmdb })
			: null;
	return { state, titleId: only?.titleId ?? null, candidates, place };
}

/** Letterboxd lists films, so only films are searched for its rows. */
export function catalogMatcher({ catalog, titles }: { catalog: Catalog; titles: Titles }): Matcher {
	const film = createMatcher({
		search: async (q) => (await catalog.search({ q: q.slice(0, 100), type: "movie", page: 1 })).items,
		load: (id) => titleCandidate(titles, "movie", id),
	});
	return (row) => (row.anime ? matchAnime(titles, { ...row, anime: row.anime }) : film(row));
}
