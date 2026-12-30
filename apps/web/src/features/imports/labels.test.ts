import { expect, test } from "bun:test";

import { choiceLabels } from "./labels";

const film = (releaseDate?: string, runtime?: number) => ({
	titleId: "t",
	name: "Arrival",
	year: 2016,
	posterUrl: null,
	releaseDate,
	runtime,
});

test("L7 choices of one name and year say what differs", () => {
	expect(choiceLabels([film("2016-11-11", 116), film("2016-04-01", 9)])).toEqual([
		"Arrival, 2016, released 2016-11-11, 116 min",
		"Arrival, 2016, released 2016-04-01, 9 min",
	]);
});

test("L7 choices with nothing to tell them apart are numbered", () => {
	expect(choiceLabels([film(), film()])).toEqual(["Arrival, 2016 (1)", "Arrival, 2016 (2)"]);
});

test("L7 a lone choice stays short", () => {
	expect(choiceLabels([film("2016-11-11", 116)])).toEqual(["Arrival, 2016"]);
});
