/** S13: where an entry's progress goes, and how entries of one show become one. */
import { describe, expect, test } from "bun:test";

import { ApiError } from "../../http/errors";
import { mergeRows, placeProgress } from "./anime";
import type { ImportRow, Placement } from "./types";

/** Season 0: 3 specials; then seasons of 12, 12 and 6 aired of 12. */
const sizes = [3, 12, 12, 12];
const titles = {
	title: async () => ({
		seasons: sizes.map((episodeCount, number) => ({ number, name: "", episodeCount, airDate: null })),
	}),
	season: async (_id: number, number: number) => ({
		unavailable: false,
		episodes: Array.from({ length: sizes[number] ?? 0 }, (_, i) => ({
			number: i + 1,
			name: "",
			airDate: null,
			runtime: null,
			aired: number < 3 || i < 6,
		})),
	}),
};
const place = (progress: number, target: { s?: number; o?: number } | null, status: ImportRow["status"] = "watching") =>
	placeProgress(titles, 1, { progress, status, target }).then((p) => p.marks);

describe("placing progress", () => {
	test("S13.1 goes to the mapped season, after its offset", async () => {
		expect(await place(5, { s: 2 })).toEqual([[2, 1, 5]]);
		expect(await place(3, { s: 1, o: 6 })).toEqual([[1, 7, 9]]);
		expect(await place(0, { s: 2 })).toEqual([]);
	});

	test("S13.1 more than the season holds runs on, up to what has aired", async () => {
		expect(await place(20, { s: 2 })).toEqual([
			[2, 1, 12],
			[3, 1, 6],
		]);
	});

	test("S13.1 a mapping without a season counts from the first episode", async () => {
		expect(await place(14, {})).toEqual([
			[1, 1, 12],
			[2, 1, 2],
		]);
	});

	test("S13.1 specials stay in season 0", async () => {
		expect(await place(9, { s: 0, o: 1 })).toEqual([[0, 2, 3]]);
	});

	test("S13.1 completed with no count marks the mapped season only", async () => {
		expect(await place(0, { s: 2 }, "completed")).toEqual([[2, 1, 12]]);
	});

	test("S13.1 a season the catalogue cannot find does not fail the import", async () => {
		const missing = {
			...titles,
			season: async (id: number, number: number) => {
				if (number === 1) throw new ApiError("NOT_FOUND", "Not found.");
				return titles.season(id, number);
			},
		};
		const found = await placeProgress(missing, 1, { progress: 3, status: "watching", target: { s: 1 } });
		// Its episodes belong to no other season.
		expect(found.marks).toEqual([]);
	});

	test("S13.1 a series picked by hand is not given a guessed season", async () => {
		const found = await placeProgress(titles, 1, { progress: 4, status: "watching", target: null });
		expect(found).toEqual({ marks: [], showEpisodes: 36, unknownSeason: true });
	});
});

const row = (status: ImportRow["status"], s: number, marks: Placement["marks"], over: Partial<ImportRow> = {}) =>
	({
		name: "x",
		year: null,
		uri: null,
		status,
		rating: null,
		completedOn: null,
		review: null,
		anime: { id: s, progress: 0, startedOn: null, tmdb: { tv: 1, s }, place: { marks, showEpisodes: 24, unknownSeason: false } },
		...over,
	}) satisfies ImportRow;

describe("one entry per show", () => {
	const one = row("completed", 1, [[1, 1, 12]], { rating: 6, completedOn: "2024-01-01" });
	const two = row("completed", 2, [[2, 1, 12]], { rating: 9, completedOn: "2025-01-01" });

	test("S13.1 every season seen is completed, with the latest season's score", () => {
		expect(mergeRows([two, one])).toMatchObject({
			status: "completed",
			rating: 9,
			completedOn: "2025-01-01",
			marks: [
				[1, 1, 12],
				[2, 1, 12],
			],
		});
	});

	test("S13.1 one season of two is still watching", () => {
		expect(mergeRows([one])).toMatchObject({ status: "watching", completedOn: null });
		expect(mergeRows([one, row("want", 2, [])]).status).toBe("watching");
		expect(mergeRows([one, row("dropped", 2, [])]).status).toBe("dropped");
		expect(mergeRows([row("want", 1, [])]).status).toBe("want");
	});

	test("S13.1 a planned special does not change the series", () => {
		expect(mergeRows([one, two, row("want", 0, [])]).status).toBe("completed");
	});

	test("a Letterboxd film is taken as it is", () => {
		const film = { ...one, anime: undefined };
		expect(mergeRows([film])).toMatchObject({ status: "completed", rating: 6, completedOn: "2024-01-01", marks: [] });
	});
});
