/** S13: the AniList download parser. No real download was available: the shape is from third-party code. */
import { describe, expect, test } from "bun:test";

import { readAniList } from "./anilist";

const entry = (series_id: number, over: Record<string, unknown> = {}) => ({
	series_id,
	series_type: 0,
	status: 2,
	score: 80,
	progress: 12,
	notes: "",
	started_on: 0,
	finished_on: 0,
	...over,
});
const file = (...lists: unknown[]) => new TextEncoder().encode(JSON.stringify({ user: {}, lists }));
const map = { "1": { tv: 100, s: 2, o: 12 }, "2": { movie: [7, 8] } };

describe("AniList file", () => {
	test("S13.1 statuses, dates, notes and the mapping are read", () => {
		const { rows } = readAniList(
			file(
				entry(1, { status: 0, notes: " <b>good</b> ", started_on: 20240105, finished_on: 20240230 }),
				entry(2, { status: 1, progress: 0, score: 0 }),
				...[2, 3, 4, 5].map((status, i) => entry(10 + i, { status })),
			),
			map,
		);
		expect(rows.map((r) => r.status)).toEqual(["watching", "want", "completed", "dropped", "on_hold", "watching"]);
		expect(rows[0]).toMatchObject({
			name: "AniList #1",
			year: null,
			uri: null,
			rating: 8,
			review: "good",
			completedOn: null,
			anime: { id: 1, progress: 12, startedOn: "2024-01-05", tmdb: { tv: 100, s: 2, o: 12 } },
		});
		expect(rows[1]).toMatchObject({ rating: null, anime: { tmdb: { movie: [7, 8] } } });
		expect(rows[2]?.anime?.tmdb).toBeUndefined();
	});

	test("S13.1 scores out of 100 or out of 10 land on 1..10", () => {
		const ratings = (...scores: number[]) =>
			readAniList(file(...scores.map((score, i) => entry(i + 1, { score }))), {}).rows.map((r) => r.rating);
		expect(ratings(100, 85, 4, 0)).toEqual([10, 9, 1, null]);
		expect(ratings(10, 8.5, 1, 0)).toEqual([10, 9, 1, null]);
	});

	test("S13.1 manga is skipped and counted, a repeated series kept once", () => {
		const read = readAniList(file(entry(1), entry(1), entry(5, { series_type: 1 })), map);
		expect(read).toMatchObject({ manga: 1, ignoredRows: 0 });
		expect(read.rows).toHaveLength(1);
	});

	test("S13.3 each kind of wrong file has its own message", () => {
		const read = (text: string) => () => readAniList(new TextEncoder().encode(text), {});
		expect(read("Date,Name,Year\n")).toThrow("Letterboxd");
		expect(() => readAniList(new Uint8Array([0x50, 0x4b, 3, 4]), {})).toThrow("Letterboxd");
		expect(read("{oops")).toThrow("not valid JSON");
		expect(read('{"anime":[]}')).toThrow("no lists");
		expect(read('{"lists":[null]}')).toThrow("Entry 1");
		expect(() => readAniList(file(entry(1, { status: 9 })), {})).toThrow("status Nocturne does not know (9)");
		expect(() => readAniList(file(entry(1, { status: "COMPLETED" })), {})).toThrow("status");
		expect(() => readAniList(file(entry(1, { series_id: -1 })), {})).toThrow("series_id");
		expect(() => readAniList(file(entry(1, { progress: 1.5 })), {})).toThrow("progress");
		expect(() => readAniList(file(entry(1, { score: 101 })), {})).toThrow("score");
		expect(() => readAniList(file(entry(1, { series_type: 7 })), {})).toThrow("series_type");
		expect(() => readAniList(file(entry(1, { notes: "x".repeat(10_241) })), {})).toThrow("10 KB");
		expect(() => readAniList(file(entry(1, { series_type: 1 })), {})).toThrow("no anime");
		expect(() => readAniList(file(...Array.from({ length: 10_001 }, (_, i) => entry(i + 1))), {})).toThrow("10,000");
	});
});
