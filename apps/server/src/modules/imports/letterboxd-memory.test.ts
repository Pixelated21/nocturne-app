/** R1 H1: a small upload must not make the server hold millions of cells. */
import { describe, expect, test } from "bun:test";

import { zip } from "../../../../../tests/support/zip";
import { readLetterboxd } from "./letterboxd";

const size = 24 * 1024 * 1024;
const upload = (data: string) => zip([{ name: "watched.csv", data }]);
const code = (data: Uint8Array) =>
	readLetterboxd(data, "export.zip").then(
		() => "accepted",
		(error) => error.code as string,
	);

describe("H1 column limits", () => {
	test("16,000 columns over 24 MB are refused", async () => {
		const header = `Name,${Array.from({ length: 16_000 }, (_, i) => i.toString(36)).join(",")}`;
		const row = `A${",".repeat(16_000)}`;
		const rows = Math.floor((size - header.length) / (row.length + 1));
		expect(await code(upload(`${header}\n${Array(rows).fill(row).join("\n")}`))).toBe("VALIDATION");
	}, 30_000);

	// Empty cells do not count towards the parser's record size.
	test.each([
		["after a short header", `Name\n`, ""],
		["as the header", "", ""],
		["behind a lone newline in a CRLF file", `Name\r\nA\r\n`, "\n"],
		["after a quoted value", `Name\n"a ""b"" c"`, ""],
	])("one endless row of commas %s is refused", async (_, start, join) => {
		const chunk = `${join}${",".repeat(60)}`;
		const data = `${start}Name${join ? chunk.repeat(size / chunk.length) : ",".repeat(size)}`;
		// Read line by line, the CRLF case hits the row limit instead of the column one.
		expect(["VALIDATION", "PAYLOAD_TOO_LARGE"]).toContain(await code(upload(data)));
	}, 30_000);

	test("commas and line breaks inside a quoted value are not columns", async () => {
		const { rows } = await readLetterboxd(
			upload(`Name,Review\nHeat,"${",".repeat(200)}\nmore"\n`),
			"export.zip",
		);
		expect(rows).toHaveLength(1);
	});

	test("unknown columns are dropped", async () => {
		const { rows } = await readLetterboxd(upload("Name,Year,__proto__,Extra\nHeat,1995,x,y\n"), "export.zip");
		expect(rows[0]).toMatchObject({ name: "Heat", year: 1995 });
	});
});
