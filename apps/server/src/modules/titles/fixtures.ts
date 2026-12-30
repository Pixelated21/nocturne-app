/**
 * Seasons and providers for the sample catalogue. All invented and labelled as
 * samples in the UI; live mode never reads this file.
 */
import { ApiError } from "../../http/errors";
import { fixtureTitles } from "../catalog/fixture-titles";
import type { TitleSource } from "./types";

const notFound = () => new ApiError("NOT_FOUND", "Not found.");

/** Orbit Nine is long enough to use the episode number grid. */
const longSeries = 900_000_219;

const find = (mediaType: string, id: number) => {
	const title = fixtureTitles.find((t) => t.mediaType === mediaType && t.id === id);
	if (!title) throw notFound();
	return title;
};

const seasonSizes = (id: number) => (id === longSeries ? [64] : Array(1 + (id % 3)).fill(8));

export const fixtureDetails: TitleSource = {
	source: "fixture",
	async title(mediaType, id) {
		const title = find(mediaType, id);
		const sizes = mediaType === "tv" ? seasonSizes(id) : [];
		const year = Number(title.releaseDate?.slice(0, 4));
		return {
			mediaType,
			externalId: id,
			isAnime: title.isAnime,
			name: title.name,
			originalName: title.originalName,
			overview: title.overview,
			posterPath: title.poster,
			backdropPath: title.backdrop,
			stillPath: title.backdrop?.replace("-wide.", "-still.") ?? null,
			releaseDate: title.releaseDate,
			runtimeMin: mediaType === "movie" ? 92 + (id % 30) : null,
			genres: title.genres,
			seasonCount: mediaType === "tv" ? sizes.length : null,
			episodeCount: mediaType === "tv" ? sizes.reduce((sum, size) => sum + size, 0) : null,
			upstreamStatus: mediaType === "movie" ? "Released" : "Returning Series",
			seasons: sizes.map((episodeCount, i) => ({
				number: i + 1,
				name: `Season ${i + 1}`,
				episodeCount,
				airDate: `${year + i}-03-01`,
			})),
		};
	},
	async season(id, number) {
		const size = seasonSizes(find("tv", id).id)[number - 1];
		if (!size) throw notFound();
		const start = Date.parse(find("tv", id).releaseDate as string) + (number - 1) * 31_536_000_000;
		return Array.from({ length: size }, (_, i) => ({
			number: i + 1,
			name: `Chapter ${i + 1}`,
			// Weekly from the season's first night, so the newest seasons have episodes to come.
			airDate: new Date(start + i * 604_800_000).toISOString().slice(0, 10),
			runtimeMin: 24,
		}));
	},
	async providers(mediaType, id, region) {
		find(mediaType, id);
		const listed = region === "US" && id % 2 === 1;
		return {
			link: null,
			providers: listed
				? [
						{
							offer: "stream",
							providerId: 1,
							name: "Sample Stream",
							logoPath: null,
						},
						{
							offer: "rent",
							providerId: 2,
							name: "Sample Store",
							logoPath: null,
						},
					]
				: [],
		};
	},
};
