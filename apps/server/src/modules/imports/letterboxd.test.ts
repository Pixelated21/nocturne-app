/**
 * S11 upload reader and Letterboxd parser. The column names come from third-party
 * descriptions of the export: nothing here has seen a real Letterboxd file.
 */
import { describe, expect, test } from "bun:test";

import { zip } from "../../../../../tests/support/zip";
import { readLetterboxd } from "./letterboxd";

const bytes = (text: string) => new TextEncoder().encode(text);
const header = "Date,Name,Year,Letterboxd URI";
const watched = `${header}\n2026-01-02,Heat,1995,https://boxd.it/a\n`;

const read = (data: Uint8Array, filename = "export.zip") => readLetterboxd(data, filename);
const csv = (text: string, filename = "watched.csv") => read(bytes(text), filename);

async function refusal(data: Uint8Array, filename = "export.zip") {
	const error = await read(data, filename).then(
		() => null,
		(caught) => caught,
	);
	return { code: error?.code as string, message: error?.message as string };
}

const big = (megabytes: number) => "x".repeat(megabytes * 1024 * 1024);

describe("S11.1 rejected files", () => {
	const cases: [name: string, data: () => Uint8Array, code: string, message: RegExp][] = [
		[
			"inflated size over 25 MB",
			() => zip([{ name: "watched.csv", data: big(26) }]),
			"PAYLOAD_TOO_LARGE",
			/25 MB/,
		],
		[
			"inflated size over 25 MB that the archive lies about",
			() => zip([{ name: "watched.csv", data: big(26), claimedSize: 100 }]),
			"VALIDATION",
			/damaged|25 MB/,
		],
		[
			"a nested archive",
			() =>
				zip([
					{ name: "watched.csv", data: watched },
					{ name: "more.zip", data: zip([{ name: "watched.csv", data: watched }]) },
				]),
			"VALIDATION",
			/archive inside/,
		],
		[
			"an archive under a CSV name",
			() => zip([{ name: "watched.csv", data: zip([{ name: "a", data: "b" }]) }]),
			"VALIDATION",
			/archive inside/,
		],
		[
			"an encrypted archive",
			() => zip([{ name: "watched.csv", data: watched, encrypted: true }]),
			"VALIDATION",
			/password/,
		],
		[
			"a ../ name",
			() =>
				zip([
					{ name: "watched.csv", data: watched },
					{ name: "../evil.csv", data: "x" },
				]),
			"VALIDATION",
			/unsafe|damaged/,
		],
		[
			"201 entries",
			() => zip(Array.from({ length: 201 }, (_, i) => ({ name: `f${i}.txt`, data: "x" }))),
			"VALIDATION",
			/200 files/,
		],
		[
			"a renamed PNG",
			() => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]),
			"VALIDATION",
			/not a ZIP or CSV/,
		],
		["invalid UTF-8", () => new Uint8Array([...bytes(`${header}\n`), 0xc3, 0x28]), "VALIDATION", /UTF-8/],
		[
			"invalid UTF-8 inside an archive",
			() => zip([{ name: "watched.csv", data: new Uint8Array([0xff, 0xfe, 0x41]) }]),
			"VALIDATION",
			/UTF-8/,
		],
		[
			"a damaged archive",
			() => zip([{ name: "watched.csv", data: watched }]).slice(0, 60),
			"VALIDATION",
			/damaged/,
		],
		[
			"an archive with none of the files",
			() => zip([{ name: "profile.csv", data: "Username\nme\n" }]),
			"VALIDATION",
			/watched\.csv/,
		],
	];
	for (const [name, data, code, message] of cases) {
		test(name, async () => {
			const got = await refusal(data(), name === "a renamed PNG" ? "watched.csv" : "export.zip");
			expect(got.code).toBe(code);
			expect(got.message).toMatch(message);
		});
	}

	const rows = (count: number) =>
		`${header}\n${Array.from({ length: count }, (_, i) => `2026-01-02,Film ${i},1995,u${i}`).join("\n")}\n`;

	test("10,000 rows are accepted and 10,001 are refused", async () => {
		expect((await csv(rows(10_000))).rows).toHaveLength(10_000);
		const got = await refusal(bytes(rows(10_001)), "watched.csv");
		expect(got).toEqual({ code: "PAYLOAD_TOO_LARGE", message: expect.stringContaining("10,000") });
	});

	test("more than 10,000 different films across files are refused", async () => {
		const other = rows(6000).replaceAll("Film", "Other");
		const got = await refusal(
			zip([
				{ name: "watched.csv", data: rows(6000) },
				{ name: "watchlist.csv", data: other },
			]),
		);
		expect(got.code).toBe("PAYLOAD_TOO_LARGE");
	});

	test("a field over 10 KB is refused", async () => {
		const got = await refusal(bytes(`${header}\n2026-01-02,${big(1).slice(0, 10_241)},1995,u\n`), "watched.csv");
		expect(got).toEqual({ code: "VALIDATION", message: expect.stringContaining("10 KB") });
	});

	test("a CSV without a Name column, an unknown file name, no rows and NUL bytes are refused", async () => {
		expect((await refusal(bytes("Title,Year\nHeat,1995\n"), "watched.csv")).message).toMatch(/Name column/);
		expect((await refusal(bytes(watched), "films.csv")).message).toMatch(/watched\.csv/);
		expect((await refusal(bytes(`${header}\n`), "watched.csv")).message).toMatch(/no films/);
		expect((await refusal(bytes(`${header}\n,He\0at,1995,u\n`), "watched.csv")).code).toBe("VALIDATION");
		expect((await refusal(bytes(`${header}\n2026-01-02,"Heat,1995,u\n`), "watched.csv")).message).toMatch(/CSV/);
	});

	test("folders and other files in the export are left alone", async () => {
		const result = await read(
			zip([
				{ name: "watched.csv", data: watched },
				{ name: "profile.csv", data: "Username\nme\n" },
				{ name: "deleted/", data: "" },
				{ name: "deleted/diary.csv", data: "not,read\n" },
				{ name: "lists/favourites.csv", data: "not read" },
			]),
		);
		expect(result.rows.map((row) => row.name)).toEqual(["Heat"]);
	});
});

describe("S11.2 parsing", () => {
	test("quoted commas, quotes, line breaks, a BOM, CRLF and half stars", async () => {
		const text =
			"\uFEFFDate,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date\r\n" +
			'2026-02-01,"Crouching Tiger, Hidden Dragon",2000,u1,4.5,,"Great,\nreally ""great"".",,2026-01-30\r\n' +
			"2026-02-01,Ran,1985,u2,0.5,,,,\r\n";
		const { rows } = await csv(text, "reviews.csv");
		expect(rows).toEqual([
			{
				name: "Crouching Tiger, Hidden Dragon",
				year: 2000,
				uri: "u1",
				status: "completed",
				rating: 9,
				completedOn: "2026-01-30",
				review: 'Great,\nreally "great".',
			},
			{ name: "Ran", year: 1985, uri: "u2", status: "completed", rating: 1, completedOn: null, review: null },
		]);
	});

	test("missing optional columns and values are empty, not errors", async () => {
		const { rows } = await csv("Name\nHeat\n", "ratings.csv");
		expect(rows).toEqual([
			{ name: "Heat", year: null, uri: null, status: "completed", rating: null, completedOn: null, review: null },
		]);
	});

	test("values that cannot be true are dropped, and nameless rows are counted", async () => {
		const result = await csv(
			"Name,Year,Rating,Watched Date\nHeat,soon,11,2026-02-30\n,1999,3,\nRan,1985,3.3,yesterday\n",
			"diary.csv",
		);
		expect(result.ignoredRows).toBe(1);
		expect(result.rows.map((r) => [r.year, r.rating, r.completedOn])).toEqual([
			[null, null, null],
			[1985, null, null],
		]);
	});

	test("review markup becomes plain text of at most 5000 characters", async () => {
		const { rows } = await csv(
			`Name,Review\nHeat,"<b>Loud</b><br/>and <script>alert(1)</script> long &amp; good"\nRan,${"a".repeat(6000)}\n`,
			"reviews.csv",
		);
		expect(rows[0]?.review).toBe("Loud\nand alert(1) long & good");
		expect(rows[1]?.review).toHaveLength(5000);
	});

	test("watchlist means want, chosen by the file name", async () => {
		expect((await csv(watched, "Watchlist.CSV")).rows[0]?.status).toBe("want");
		expect((await csv(watched)).rows[0]).toMatchObject({ status: "completed", completedOn: null });
	});
});

describe("S11.3 one film across files", () => {
	test("becomes one row with the right status, rating and date", async () => {
		const { rows } = await read(
			zip([
				{ name: "watchlist.csv", data: `${header}\n2025-01-01,Heat,1995,film\n2025-01-01,Ran,1985,film2\n` },
				{ name: "watched.csv", data: `${header}\n2025-03-01,Heat,1995,film\n` },
				{
					name: "diary.csv",
					data: "Name,Year,Letterboxd URI,Rating,Watched Date\nheat ,1995,entry1,2,2025-03-01\nHeat,1995,entry2,3,2026-05-05\n",
				},
				{ name: "ratings.csv", data: "Name,Year,Letterboxd URI,Rating\nHeat,1995,film,4.5\n" },
				{
					name: "reviews.csv",
					data: "Name,Year,Letterboxd URI,Rating,Review,Watched Date\nHeat,1995,entry1,2,Fine.,2025-03-01\n",
				},
			]),
		);
		expect(rows).toEqual([
			{
				name: "Heat",
				year: 1995,
				uri: "film",
				status: "completed",
				// The current rating wins over what was given at any one viewing.
				rating: 9,
				completedOn: "2026-05-05",
				review: "Fine.",
			},
			{ name: "Ran", year: 1985, uri: "film2", status: "want", rating: null, completedOn: null, review: null },
		]);
	});

	test("without ratings.csv the latest viewing's rating is used; other years stay apart", async () => {
		const { rows } = await read(
			zip([
				{
					name: "diary.csv",
					data: "Name,Year,Rating,Watched Date\nSolaris,1972,5,2026-01-01\nSolaris,1972,1,2024-01-01\nSolaris,2002,3,\n",
				},
			]),
		);
		expect(rows.map((r) => [r.year, r.rating, r.completedOn])).toEqual([
			[1972, 10, "2026-01-01"],
			[2002, 6, null],
		]);
	});
});
