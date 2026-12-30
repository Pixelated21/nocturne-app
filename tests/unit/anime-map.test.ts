/** S13: the derived AniList → TMDB map and its licence (ODbL, ARCHITECTURE.md §6.1). */
import { describe, expect, test } from "bun:test";

import committed from "../../packages/db/seed/anime-map.json";
import { buildMap } from "../../scripts/build-anime-map";

describe("anime map", () => {
	test("S13 keeps only what matching needs", () => {
		expect(
			buildMap([
				{ anilist_id: 1, themoviedb_id: { tv: 10 }, season: { tmdb: 2 }, episode_offset: { tmdb: 12 } },
				{ anilist_id: 2, themoviedb_id: { movie: [20, 21] } },
				{ anilist_id: 3, themoviedb_id: { tv: 30 }, season: { tvdb: 1 } },
				{ anilist_id: 4 },
				{ themoviedb_id: { tv: 50 } },
				{ anilist_id: 1, themoviedb_id: { tv: 99 } },
			]),
		).toEqual({ "1": { tv: 10, s: 2, o: 12 }, "2": { movie: [20, 21] }, "3": { tv: 30 } });
	});

	test("S13 the committed file carries its licence and notice", () => {
		expect(committed.license).toBe("ODbL-1.0");
		expect(committed.notice).toContain("Open Database License");
		expect(committed.source).toContain("Fribb/anime-lists");
		expect(committed.commit).toMatch(/^[0-9a-f]{40}$/);
		expect(Object.keys(committed.entries).length).toBeGreaterThan(5000);
	});
});
