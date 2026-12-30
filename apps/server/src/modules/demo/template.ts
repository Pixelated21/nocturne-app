/**
 * What a demo sandbox starts with (ARCHITECTURE.md section 8). One shape, two
 * sets of titles, so it works with the sample catalogue and with TMDB.
 */
import type { TitleSource } from "../titles/types";

type Status = "want" | "watching" | "completed" | "on_hold" | "dropped";

const fixtureFilm = (n: number) => 900_000_100 + n;
const fixtureSeries = (n: number) => 900_000_200 + n;

/**
 * 22 films and 18 series, in the order `filmStatuses` and `seriesStatuses` give.
 * The sample catalogue's first four films are left out: the sample import file
 * adds them. The TMDB ids are long-lived, well-known works.
 */
export const catalogue: Record<TitleSource["source"], { films: number[]; series: number[] }> = {
	fixture: {
		films: Array.from({ length: 22 }, (_, i) => fixtureFilm(i + 5)),
		series: [1, 19, 6, 14, 21, 25, 9, 10, 13, 17, 27, 2, 3, 4, 12, 5, 7, 8].map(fixtureSeries),
	},
	tmdb: {
		films: [
			278, 238, 155, 27205, 157336, 496243, 129, 372058, 603, 545611, 438631, 313369, 680, 872585,
			346698, 76341, 244786, 419430, 128, 194, 120, 329,
		],
		series: [
			66732, 95396, 136315, 209867, 37854, 94605, 1396, 87108, 70523, 76331, 31911, 100088, 85937,
			95479, 1429, 2316, 1668, 1399,
		],
	},
};

const times = <T>(n: number, value: T) => Array<T>(n).fill(value);

export const filmStatuses: Status[] = [
	...times<Status>(13, "completed"),
	...times<Status>(7, "want"),
	"on_hold",
	"dropped",
];
export const seriesStatuses: Status[] = [
	...times<Status>(6, "watching"),
	...times<Status>(5, "completed"),
	...times<Status>(4, "want"),
	...times<Status>(2, "on_hold"),
	"dropped",
];

/** Positions below are into the 40 titles: films 0 to 21, then series 22 to 39. */
export const demoLists: { name: string; description: string; titles: number[] }[] = [
	{ name: "Night shifts", description: "For when sleep is not happening.", titles: [0, 3, 6, 9, 22] },
	{ name: "Watch with Mum", description: "Nothing too grim.", titles: [13, 14, 33, 34] },
	{ name: "All-time favourites", description: "", titles: [1, 2, 28, 29, 5, 7] },
];

type CastMember = {
	handle: string;
	/** What the sandbox already is to them. */
	relation: "friend" | "asking" | "stranger";
	watched: [position: number, rating: number][];
	reviews: [position: number, body: string][];
	list?: { name: string; titles: number[] };
};

export const cast: CastMember[] = [
	{
		handle: "mara_ellis",
		relation: "friend",
		watched: [[0, 9], [2, 8], [28, 10], [22, 8]],
		reviews: [[0, "Held up on a second watch. The last twenty minutes are the whole point."]],
		list: { name: "Rainy Sunday", titles: [0, 2, 4] },
	},
	{
		handle: "theo_banks",
		relation: "friend",
		watched: [[1, 7], [3, 9], [29, 8], [23, 9]],
		reviews: [[3, "Loud, strange and better than I expected."]],
	},
	{
		handle: "priya_nair",
		relation: "friend",
		watched: [[5, 10], [6, 8], [30, 7]],
		reviews: [[5, "I have told everyone I know to watch this. Now I am telling you."]],
	},
	{
		handle: "jonah_reid",
		relation: "friend",
		watched: [[7, 6], [8, 8], [31, 9]],
		reviews: [[8, "Slow first half. Stay with it."]],
	},
	{ handle: "lena_ortiz", relation: "asking", watched: [[9, 7]], reviews: [] },
	{ handle: "sam_okafor", relation: "stranger", watched: [[10, 8]], reviews: [] },
];
