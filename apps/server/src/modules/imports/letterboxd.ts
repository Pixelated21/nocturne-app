/**
 * Letterboxd export → one row per film. Letterboxd does not publish the format:
 * these column names come from third-party descriptions and have NOT been checked
 * against a real export (ARCHITECTURE.md §11.2).
 */
import { Readable } from "node:stream";

import { CsvError, parse } from "csv-parse";

import type { ImportRow } from "./types";
import { type ImportFile, invalid, readUpload, tooLarge } from "./upload";

const maxRows = 10_000;
const maxFieldBytes = 10 * 1024;
const maxReviewLength = 5000;
/** A real export has about a dozen. */
const maxColumns = 64;
/** The only ones kept: everything else is dropped as each row is parsed. */
const knownColumns = new Set(["Name", "Year", "Letterboxd URI", "Watched Date", "Rating", "Review"]);
/** In this order, so a film's name and link come from a film file, not a diary entry. */
const fileNames = ["watched.csv", "ratings.csv", "watchlist.csv", "diary.csv", "reviews.csv"] as const;

const rowLimit = () => tooLarge("The import is limited to 10,000 rows.");
const fieldLimit = () => invalid("A value in the file is longer than 10 KB.");

/** Feeds the parser in pieces so a large file cannot hold the event loop. */
async function* pieces(bytes: Buffer) {
	for (let at = 0; at < bytes.length; at += 65_536) {
		await new Promise(setImmediate);
		yield bytes.subarray(at, at + 65_536);
	}
}

/**
 * Refuses a row with too many cells before the parser sees it: the parser builds a
 * whole row first, and empty cells do not count towards its record size. Quoted
 * commas and line breaks are part of a value.
 */
function checkColumns(bytes: Buffer) {
	let columns = 1;
	let quoted = false;
	for (const byte of bytes) {
		if (byte === 0x22) quoted = !quoted;
		else if (quoted) continue;
		else if (byte === 0x0a || byte === 0x0d) columns = 1;
		else if (byte === 0x2c && ++columns > maxColumns) {
			throw invalid(`A row in the file has more than ${maxColumns} columns.`);
		}
	}
}

async function records({ name, bytes }: ImportFile) {
	checkColumns(bytes);
	let header: string[] = [];
	const parser = Readable.from(pieces(bytes)).pipe(
		parse({
			bom: true,
			columns: (names: string[]) => {
				header = names.map((column) => column.trim());
				return header.map((column) => (knownColumns.has(column) ? column : false));
			},
			// The same line endings `checkColumns` counts by, not only the first one seen.
			record_delimiter: ["\r\n", "\n", "\r"],
			relax_column_count: true,
			skip_empty_lines: true,
			max_record_size: 100_000,
		}),
	);
	const rows: Record<string, string>[] = [];
	try {
		for await (const record of parser) {
			const row = record as Record<string, string>;
			for (const value of Object.values(row)) {
				if (Buffer.byteLength(value) > maxFieldBytes) throw fieldLimit();
			}
			if (rows.push(row) > maxRows) throw rowLimit();
		}
	} catch (error) {
		if (!(error instanceof CsvError)) throw error;
		if (error.code === "CSV_MAX_RECORD_SIZE") throw fieldLimit();
		throw invalid(`${name} is not a readable CSV file.`);
	}
	if (header.length > 0 && !header.includes("Name")) {
		throw invalid(`${name} has no Name column.`);
	}
	return rows;
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };

function plainText(value: string) {
	const text = value
		.replace(/<br\s*\/?>|<\/p>/gi, "\n")
		.replace(/<\/?[a-z][^<>]*>/gi, "")
		.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => entities[name] as string)
		.trim();
	// By code point: half a surrogate pair is something Postgres refuses.
	return [...text].slice(0, maxReviewLength).join("") || null;
}

function year(value: string | undefined) {
	const found = /^\d{4}$/.test(value?.trim() ?? "") ? Number(value) : 0;
	return found >= 1870 && found <= 2200 ? found : null;
}

function date(value: string | undefined) {
	const text = value?.trim() ?? "";
	if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
	const time = Date.parse(`${text}T00:00:00Z`);
	// Date.parse rolls 30 February over into March.
	return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text) ? text : null;
}

/** Half stars out of five become 1..10 with nothing lost. */
function rating(value: string | undefined) {
	const doubled = Number(value?.trim() || Number.NaN) * 2;
	return Number.isInteger(doubled) && doubled >= 1 && doubled <= 10 ? doubled : null;
}

type Film = {
	row: ImportRow;
	/** From ratings.csv: what the film is rated now. */
	current: number | null;
	/** From the latest dated viewing that had a rating. */
	viewed: { on: string; rating: number } | null;
	reviewedOn: string;
};

export async function readLetterboxd(upload: Uint8Array, filename: string) {
	const files = await readUpload(upload, filename, fileNames);
	const order = (file: ImportFile) => (fileNames as readonly string[]).indexOf(file.name);
	const films = new Map<string, Film>();
	let ignoredRows = 0;

	for (const file of files.sort((a, b) => order(a) - order(b))) {
		for (const record of await records(file)) {
			const name = record.Name?.trim();
			if (!name) {
				ignoredRows += 1;
				continue;
			}
			const released = year(record.Year);
			const key = `${name.normalize("NFKC").replace(/\s+/g, " ").toLowerCase()}|${released}`;
			let film = films.get(key);
			if (!film) {
				const row: ImportRow = {
					name,
					year: released,
					uri: record["Letterboxd URI"]?.trim() || null,
					status: "want",
					rating: null,
					completedOn: null,
					review: null,
				};
				film = { row, current: null, viewed: null, reviewedOn: "" };
				if (films.set(key, film).size > maxRows) throw rowLimit();
			}

			// Watched, rated, logged or reviewed all mean it has been seen.
			if (file.name !== "watchlist.csv") film.row.status = "completed";
			const watched = date(record["Watched Date"]);
			if (watched && watched > (film.row.completedOn ?? "")) film.row.completedOn = watched;
			const stars = rating(record.Rating);
			if (stars !== null) {
				if (file.name === "ratings.csv") film.current = stars;
				else if (!film.viewed || (watched ?? "") >= film.viewed.on) {
					film.viewed = { on: watched ?? "", rating: stars };
				}
			}
			const review = record.Review ? plainText(record.Review) : null;
			if (review && (watched ?? "") >= film.reviewedOn) {
				film.row.review = review;
				film.reviewedOn = watched ?? "";
			}
		}
	}

	const rows = [...films.values()].map(({ row, current, viewed }) => ({
		...row,
		rating: current ?? viewed?.rating ?? null,
	}));
	if (rows.length === 0) throw invalid("The file has no films in it.");
	return { rows, ignoredRows };
}
