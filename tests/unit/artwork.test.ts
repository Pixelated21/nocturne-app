import { expect, test } from "bun:test";

import { textless } from "../../apps/server/src/modules/titles/live";

const image = (file_path: string, extra: Record<string, unknown> = {}) => ({
	file_path,
	iso_639_1: null,
	width: 1920,
	height: 1080,
	vote_average: 5,
	vote_count: 1,
	...extra,
});

test("stage art is textless, large, near 16:9, best voted first", () => {
	const backdrops = [
		image("/few.jpg"),
		image("/many.jpg", { vote_count: 9 }),
		image("/best.jpg", { vote_average: 8 }),
		image("/english.jpg", { iso_639_1: "en", vote_average: 10 }),
		image("/small.jpg", { width: 1279, height: 720, vote_average: 10 }),
		image("/wide.jpg", { width: 2560, height: 1080, vote_average: 10 }),
		image("https://elsewhere.example/x.jpg", { vote_average: 10 }),
	];
	expect(textless({ backdrops })).toEqual(["/best.jpg", "/many.jpg", "/few.jpg"]);
});

test("no images means no stage art", () => {
	expect(textless(undefined)).toEqual([]);
	expect(textless({ backdrops: "nonsense" })).toEqual([]);
});
