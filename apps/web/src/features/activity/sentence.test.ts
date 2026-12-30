import { expect, test } from "bun:test";

import { seasonLabel } from "../../lib/seasons";
import { sentence } from "./sentence";

test("L8 season 0 is Specials everywhere it is named", () => {
	expect([0, 1].map(seasonLabel)).toEqual(["Specials", "Season 1"]);
	const item = { type: "tracked", action: "episodes", title: { name: "Show" }, season: 0, episode: 2, count: 1 };
	expect(sentence(item as never)).toBe("watched Show, specials, episode 2");
});
