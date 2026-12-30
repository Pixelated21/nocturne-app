/** Title, season and provider reads from TMDB. Postgres caches them, not this file. */
import { ApiError } from "../../http/errors";
import type { createTmdbClient } from "../catalog/tmdb-client";
import { isAnime, type MediaType } from "../catalog/types";
import type { Offer, ProviderDetails, TitleDetails, TitleSource } from "./types";

type Row = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const whole = (value: unknown) => (Number.isSafeInteger(value) ? (value as number) : null);
const list = (value: unknown) => (Array.isArray(value) ? (value as Row[]) : []);
const isoDate = (value: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(text(value)) ? text(value) : null);
const path = (value: unknown) => (/^\/[\w.-]+$/.test(text(value)) ? text(value) : null);

/** DESIGN.md "Artwork rules": textless, 1280 wide or more, close to 16:9, best voted first. */
export function textless(images: unknown) {
	return list((images as Row | undefined)?.backdrops)
		.flatMap((image) => {
			const file = path(image.file_path);
			const width = Number(image.width);
			const ratio = width / Number(image.height);
			if (!file || image.iso_639_1 !== null || !(width >= 1280)) return [];
			if (!(ratio >= 1.7 && ratio <= 1.8)) return [];
			return { file, average: Number(image.vote_average) || 0, count: Number(image.vote_count) || 0 };
		})
		.sort((a, b) => b.average - a.average || b.count - a.count)
		.map((image) => image.file);
}

const notFound = () => new ApiError("NOT_FOUND", "Not found.");

function readTitle(mediaType: MediaType, id: number) {
	return (body: unknown): TitleDetails | null => {
		const row = (body ?? {}) as Row;
		const film = mediaType === "movie";
		const name = text(film ? row.title : row.name);
		if (row.adult === true) return null;
		if (row.id !== id || !name) throw new Error("unexpected shape");
		const [backdrop, still] = textless(row.images);
		const genres = list(row.genres).flatMap((genre) => whole(genre.id) ?? []);
		return {
			mediaType,
			externalId: id,
			isAnime: isAnime(genres, text(row.original_language)),
			name,
			originalName: text(film ? row.original_title : row.original_name) || name,
			overview: text(row.overview),
			posterPath: path(row.poster_path),
			backdropPath: backdrop ?? null,
			stillPath: still ?? null,
			releaseDate: isoDate(film ? row.release_date : row.first_air_date),
			runtimeMin: film ? whole(row.runtime) || null : null,
			genres,
			seasonCount: film ? null : whole(row.number_of_seasons),
			episodeCount: film ? null : whole(row.number_of_episodes),
			upstreamStatus: text(row.status) || null,
			seasons: list(row.seasons).flatMap((season) => {
				const number = whole(season.season_number);
				return number === null
					? []
					: {
							number,
							name: text(season.name) || `Season ${number}`,
							episodeCount: whole(season.episode_count) ?? 0,
							airDate: isoDate(season.air_date),
						};
			}),
		};
	};
}

function readSeason(body: unknown) {
	const { episodes } = (body ?? {}) as Row;
	if (!Array.isArray(episodes)) throw new Error("unexpected shape");
	const seen = new Set<number>();
	return (episodes as Row[]).flatMap((episode) => {
		const number = whole(episode.episode_number);
		if (number === null || seen.has(number)) return [];
		seen.add(number);
		return {
			number,
			name: text(episode.name) || `Episode ${number}`,
			airDate: isoDate(episode.air_date),
			runtimeMin: whole(episode.runtime),
		};
	});
}

// "free" and "ads" are ways of streaming; the reader only needs the three offers.
const offers: [string, Offer][] = [
	["flatrate", "stream"],
	["free", "stream"],
	["ads", "stream"],
	["rent", "rent"],
	["buy", "buy"],
];

const readProviders = (region: string) => (body: unknown) => {
	const { results } = (body ?? {}) as Row;
	if (!results || typeof results !== "object") throw new Error("unexpected shape");
	const here = ((results as Row)[region] ?? {}) as Row;
	const found = new Map<string, ProviderDetails>();
	for (const [field, offer] of offers) {
		for (const entry of list(here[field])) {
			const providerId = whole(entry.provider_id);
			const name = text(entry.provider_name);
			if (providerId === null || !name) continue;
			found.set(`${offer}:${providerId}`, {
				offer,
				providerId,
				name,
				logoPath: path(entry.logo_path),
			});
		}
	}
	const link = text(here.link);
	return {
		link: link.startsWith("https://www.themoviedb.org/") ? link : null,
		providers: [...found.values()],
	};
};

export function liveTitles(get: ReturnType<typeof createTmdbClient>): TitleSource {
	const query = { language: "en-US" };
	return {
		source: "tmdb",
		async title(mediaType, id) {
			const details = await get(
				`/${mediaType}/${id}`,
				{ ...query, append_to_response: "images", include_image_language: "null" },
				0,
				readTitle(mediaType, id),
			);
			if (!details) throw notFound();
			return details;
		},
		season: (id, number) => get(`/tv/${id}/season/${number}`, query, 0, readSeason),
		// The media type picks the endpoint: series never use the film one (K4).
		providers: (mediaType, id, region) =>
			get(`/${mediaType}/${id}/watch/providers`, {}, 0, readProviders(region)),
	};
}
