/**
 * The demo's Letterboxd `watched.csv`, one for each catalogue. In both, the last
 * film is misspelled so a visitor can find it by hand.
 */
const csv = (rows: string[]) => `Date,Name,Year,Letterboxd URI\n${rows.join("\n")}\n`;

/** Sample-catalogue films the demo library does not already hold. Also used by tests. */
export const sampleLetterboxd = csv([
	"2026-01-03,Red Meridian,2026,sample-1",
	"2026-01-10,Salt Water,2026,sample-2",
	"2026-01-17,Night Freight,2024,sample-3",
	"2026-01-24,The Ninth Flor,2025,sample-4",
]);

// Checked against TMDB on 2026-12-29: each name has one film within a year of it, so
// it matches by itself. "Arrival" and "Moonlight" have namesakes and did not.
const liveSample = csv([
	"2026-01-03,Heat,1995,sample-1",
	"2026-01-10,The Grand Budapest Hotel,2014,sample-2",
	"2026-01-17,Blade Runner 2049,2017,sample-3",
	"2026-01-24,Paddingtn 2,2017,sample-4",
]);

export const sampleFor = (source: "tmdb" | "fixture") => (source === "tmdb" ? liveSample : sampleLetterboxd);
