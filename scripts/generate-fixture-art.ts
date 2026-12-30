/** Draws the original placeholder posters for the sample catalogue: `bun scripts/generate-fixture-art.ts`. */
import { fixtureTitles } from "../apps/server/src/modules/catalog/fixture-titles";

const ink = {
	void: "#080808",
	raised: "#1D1C1A",
	cream: "#F4EDE1",
	pink: "#FF1A6B",
	lime: "#CBFF00",
	yellow: "#FFE600",
	ultra: "#1A3CFF",
	orange: "#FF4D00",
};
type Ink = keyof typeof ink;
const pairs: [ground: Ink, figure: Ink][] = [
	["raised", "orange"],
	["ultra", "lime"],
	["pink", "cream"],
	["orange", "cream"],
	["yellow", "orange"],
	["lime", "ultra"],
	["raised", "yellow"],
];
const light: Ink[] = ["yellow", "lime", "cream"];

const shapes = [
	(c: string) => `<circle cx="100" cy="180" r="70" fill="${c}"/><path d="M0 210h200v90H0z" fill="${ink.void}"/>`,
	(c: string) =>
		`<circle cx="100" cy="180" r="72" fill="none" stroke="${c}" stroke-width="10"/><circle cx="100" cy="180" r="34" fill="${c}"/>`,
	(c: string) => `<path d="M100 100l80 160H20z" fill="${c}"/><path d="M0 250h200v50H0z" fill="${ink.void}"/>`,
	(c: string) =>
		[0, 1, 2, 3].map((i) => `<path d="M0 ${150 + i * 40}q50-36 100 0t100 0v18q-50 36-100 0t-100 0z" fill="${c}"/>`).join(""),
	(c: string) => `<path d="M30 300V170h34v-44h34v84h30v-60h42v150z" fill="${c}"/>`,
	(c: string) => `<path d="M45 110h110v190H45z" fill="${ink.void}"/><path d="M80 300V200h40v100z" fill="${c}"/>`,
];

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** At most 12 characters a line, so a title fits the 200-wide poster. */
function lines(name: string) {
	const out: string[] = [];
	for (const word of name.toUpperCase().split(" ")) {
		const last = out.at(-1);
		if (last && last.length + word.length < 12) out[out.length - 1] = `${last} ${word}`;
		else out.push(word);
	}
	return out;
}

for (const [index, title] of fixtureTitles.entries()) {
	const [ground, figure] = pairs[index % pairs.length] as [Ink, Ink];
	const words = lines(title.name)
		.map(
			(line, i) =>
				`<text x="14" y="${34 + i * 24}" font-family="Arial,sans-serif" font-weight="800" font-size="${line.length > 9 ? 17 : 22}" fill="${light.includes(ground) ? ink.void : ink.cream}">${escape(line)}</text>`,
		)
		.join("");
	const shape = shapes[(index + Math.floor(index / shapes.length)) % shapes.length] as (c: string) => string;
	await Bun.write(
		`apps/web/public${title.poster}`,
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><path d="M0 0h200v300H0z" fill="${ink[ground]}"/>${shape(ink[figure])}${words}</svg>\n`,
	);
}
// Invented 16:9 scenes with no lettering, as a textless backdrop has none.
let wides = 0;
for (const [index, title] of fixtureTitles.entries()) {
	if (!title.backdrop) continue;
	const [ground, figure] = pairs[index % pairs.length] as [Ink, Ink];
	const shape = shapes[index % shapes.length] as (c: string) => string;
	for (const [suffix, x, scale] of [["wide", 1010, 3], ["still", 180, 2]] as const) {
		await Bun.write(
			`apps/web/public${title.backdrop.replace("-wide.", `-${suffix}.`)}`,
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><path d="M0 0h1600v900H0z" fill="${ink[ground]}"/><g transform="translate(${x} ${900 - 300 * scale}) scale(${scale})">${shape(ink[figure])}</g><path d="M0 760l420-90 380 70 440-120 360 100v180H0z" fill="${ink.void}"/></svg>\n`,
		);
	}
	wides++;
}
console.log(`${fixtureTitles.length} posters and ${wides} scene pairs written`);
