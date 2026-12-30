/**
 * The AniList "GDPR Data Download" → one row per anime entry. AniList does not
 * publish the format: field names and number codes come from third-party code
 * (ARCHITECTURE.md §11.2) and have NOT been checked against a real download.
 * Nothing here, or anywhere in the server, calls AniList.
 */
import type { Status } from "../tracking/rules";
import type { AnimeTarget, ImportRow } from "./types";
import { invalid, tooLarge } from "./upload";

const maxRows = 10_000;
const maxFieldBytes = 10 * 1024;
const maxReviewLength = 5000;
/** AniList stores 0 current, 1 planning, 2 completed, 3 dropped, 4 paused, 5 repeating. */
const statusOf: Status[] = ["watching", "want", "completed", "dropped", "on_hold", "watching"];

export type AnimeMap = Record<string, AnimeTarget>;

const notOurs =
	"This looks like a Letterboxd export or another file. Choose the .json file from AniList's GDPR Data Download.";

function parse(upload: Uint8Array): unknown[] {
	let text: string;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(upload).trim();
	} catch {
		throw invalid(notOurs);
	}
	if (!text.startsWith("{") && !text.startsWith("[")) throw invalid(notOurs);
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw invalid("This AniList file is not valid JSON. Download it again.");
	}
	const lists = (data as { lists?: unknown } | null)?.lists;
	if (!Array.isArray(lists)) {
		throw invalid("This JSON is not an AniList data download: it has no lists.");
	}
	return lists;
}

/** yyyymmdd as a number; 0 and part-known dates are no date. */
function date(value: unknown) {
	const text = String(value ?? "").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
	const time = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : Number.NaN;
	return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text) ? text : null;
}

export function readAniList(upload: Uint8Array, map: AnimeMap) {
	const lists = parse(upload);
	const entries = new Map<number, Record<string, any>>();
	let manga = 0;
	let top = 0;

	for (const [index, value] of lists.entries()) {
		const at = `Entry ${index + 1}`;
		const bad = (field: string) => invalid(`${at} has an unexpected ${field}. Nothing was imported.`);
		if (!value || typeof value !== "object") throw invalid(`${at} is not a list entry. Nothing was imported.`);
		const entry = value as Record<string, any>;
		if (entry.series_type !== 0 && entry.series_type !== 1) throw bad("series_type");
		const { score } = entry;
		if (typeof score !== "number" || !(score >= 0 && score <= 100)) throw bad("score");
		// Manga scores are evidence of the scale too.
		top = Math.max(top, score);
		if (entry.series_type === 1) {
			manga += 1;
			continue;
		}
		if (!Number.isInteger(entry.series_id) || entry.series_id <= 0) throw bad("series_id");
		if (!statusOf[entry.status]) {
			const shown = JSON.stringify(entry.status)?.slice(0, 20);
			throw invalid(`${at} has a status Nocturne does not know (${shown}). Nothing was imported.`);
		}
		if (!Number.isInteger(entry.progress) || entry.progress < 0) throw bad("progress");
		if (typeof entry.notes === "string" && Buffer.byteLength(entry.notes) > maxFieldBytes) {
			throw invalid("A value in the file is longer than 10 KB.");
		}
		if (!entries.has(entry.series_id)) entries.set(entry.series_id, entry);
		if (entries.size > maxRows) throw tooLarge("The import is limited to 10,000 rows.");
	}
	if (entries.size === 0) throw invalid("The file has no anime in it. Manga is not imported.");

	// The download does not name its score format. Above 10 it is out of 100.
	const divisor = top > 10 ? 10 : 1;
	const rows: ImportRow[] = [...entries].map(([id, entry]) => {
		const notes = typeof entry.notes === "string" ? Buffer.from(entry.notes.replaceAll("\u0000", "")).toString() : "";
		const plain = notes.replace(/<\/?[a-z][^<>]*>/gi, "").trim();
		return {
			// The download has no titles; the match supplies the name.
			name: `AniList #${id}`,
			year: null,
			// The web app builds the entry's link from the id: the server holds no AniList address.
			uri: null,
			status: statusOf[entry.status] as Status,
			rating: entry.score > 0 ? Math.min(10, Math.max(1, Math.round(entry.score / divisor))) : null,
			completedOn: date(entry.finished_on),
			review: [...plain].slice(0, maxReviewLength).join("") || null,
			anime: {
				id,
				progress: entry.progress,
				startedOn: date(entry.started_on),
				tmdb: map[id],
			},
		};
	});
	return { rows, ignoredRows: 0, manga };
}
