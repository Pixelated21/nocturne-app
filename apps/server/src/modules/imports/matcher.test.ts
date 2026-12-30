import { describe, expect, test } from "bun:test";

import { createMatcher } from "./matcher";
import type { ImportRow } from "./types";

const row = (name: string, year: number | null): ImportRow => ({
	name,
	year,
	uri: null,
	status: "completed",
	rating: null,
	completedOn: null,
	review: null,
});

const films = [
	{ id: 1, name: "Suspiria", originalName: "Suspiria", releaseDate: "1977-02-01" },
	{ id: 2, name: "Suspiria", originalName: "Suspiria", releaseDate: "2018-10-26" },
	{ id: 3, name: "Amélie", originalName: "Le Fabuleux Destin d'Amélie Poulain", releaseDate: "2001-04-25" },
	{ id: 4, name: "Suspiria Two", originalName: "Suspiria Two", releaseDate: "2018-01-01" },
];

const matcher = createMatcher({
	search: async () => films,
	load: async (id) => {
		const film = films.find((f) => f.id === id) as (typeof films)[number];
		return { titleId: `t${id}`, name: film.name, year: Number(film.releaseDate.slice(0, 4)), posterUrl: null };
	},
});

describe("S12.1 matching", () => {
	test("exact name and year is matched, also one year out", async () => {
		expect(await matcher(row("Suspiria", 2018))).toMatchObject({ state: "matched", titleId: "t2" });
		expect(await matcher(row("suspiria", 1978))).toMatchObject({ state: "matched", titleId: "t1" });
	});

	test("remakes that cannot be told apart are ambiguous with both offered", async () => {
		const found = await matcher(row("Suspiria", null));
		expect(found).toMatchObject({ state: "ambiguous", titleId: null });
		expect(found.candidates.map((c) => c.titleId)).toEqual(["t1", "t2"]);
	});

	test("accents, punctuation and the original name are matched", async () => {
		expect(await matcher(row("Amelie", 2001))).toMatchObject({ state: "matched", titleId: "t3" });
		expect(await matcher(row("Le fabuleux destin d’Amelie Poulain", 2001))).toMatchObject({ titleId: "t3" });
	});

	test("another name or a far year is unmatched, never guessed", async () => {
		expect(await matcher(row("Nobody Made This", 2018))).toEqual({ state: "unmatched", titleId: null, candidates: [] });
		expect((await matcher(row("Suspiria", 1995))).state).toBe("unmatched");
	});
});
