// Invented titles, people and art for the dev-only design preview. Never imported by production code.
import type { Section } from "@nocturne/ui/components/app-shell";
import type { Episode } from "@nocturne/ui/components/episodes";
import type { TitleSummary } from "@nocturne/ui/components/poster";

// Brand inks, repeated here only because a data-URI image cannot read CSS variables.
const ink = { v: "080808", c: "F4EDE1", p: "FF1A6B", l: "CBFF00", y: "FFE600", u: "1A3CFF", o: "FF4D00" } as const;
type Ink = keyof typeof ink;
type Shape = "sun" | "moon" | "city" | "rings" | "waves" | "door";

function art(words: string, shape: Shape, bg: Ink, fg: Ink) {
	const f = (k: Ink) => `#${ink[k]}`;
	const shapes: Record<Shape, string> = {
		sun: `<circle cx="100" cy="165" r="78" fill="${f(fg)}"/><path d="M0 186h200v10H0zM0 208h200v92H0z" fill="${f("v")}"/><path d="M96 208V100h8v108z" fill="${f("c")}"/>`,
		moon: `<circle cx="108" cy="140" r="70" fill="${f(fg)}"/><circle cx="142" cy="118" r="60" fill="${f(bg)}"/><path d="M26 300V230l20-10v-48h5v46l34-6 42 14v74z" fill="${f("v")}"/>`,
		city: `<circle cx="140" cy="115" r="44" fill="${f(fg)}"/><path d="M0 300V190h34v-40h30v66h40v-44h28v62h24v-70h44v136z" fill="${f("v")}"/>`,
		rings: `<g fill="none" stroke="${f(fg)}" stroke-width="8"><ellipse cx="100" cy="170" rx="90" ry="32" transform="rotate(-24 100 170)"/><circle cx="100" cy="170" r="72"/></g><circle cx="100" cy="170" r="36" fill="${f("c")}"/>`,
		waves: [0, 1, 2, 3, 4].map((i) => `<path d="M0 ${130 + i * 34}q25-28 50 0t50 0t50 0t50 0V300H0Z" fill="${f(i % 2 ? "v" : fg)}"/>`).join(""),
		door: `<path d="M40 80h120v220H40z" fill="${f("v")}"/><path d="M82 300V190h36v110z" fill="${f(fg)}"/><path d="M58 104h24v22H58zM118 104h24v22h-24zM58 148h24v22H58z" fill="${f(fg)}"/>`,
	};
	const light = bg === "y" || bg === "l" || bg === "c";
	const text = words
		.split("|")
		.map((w, i) => `<text x="14" y="${34 + i * 25}" font-family="Arial,sans-serif" font-weight="800" font-size="${w.length > 8 ? 20 : 24}" fill="${f(light ? "v" : "c")}">${w}</text>`)
		.join("");
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><path d="M0 0h200v300H0z" fill="${f(bg)}"/>${shapes[shape]}${text}</svg>`;
	return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const at = (screen: string) => `/design/${screen}`;
const make = (id: string, name: string, meta: string, words: string, shape: Shape, bg: Ink, fg: Ink, screen = "title"): TitleSummary => ({
	id,
	name,
	meta,
	poster: art(words, shape, bg, fg),
	href: at(screen),
});

export const hrefs: Record<Section, string> = {
	discover: at("discover"),
	movies: at("discover"),
	anime: at("season"),
	series: at("title"),
	library: at("library"),
	parties: at("parties"),
	search: at("search"),
	notifications: at("notifications"),
	profile: at("settings"),
	signup: at("signup"),
};

export const meridian = make("meridian", "Red Meridian", "Film, 2026", "RED|MERIDIAN", "sun", "v", "o");
export const harbour = make("harbour", "Glass Harbour", "Series, 2025", "GLASS|HARBOUR", "city", "u", "o");
export const radio = make("radio", "Paper Moon Radio", "Anime, 2024", "PAPER MOON|RADIO", "moon", "p", "c");
export const orbit = make("orbit", "Orbit Nine", "Anime, 2023", "ORBIT|NINE", "rings", "u", "l", "season");
export const salt = make("salt", "Salt Water", "Film, 2026", "SALT|WATER", "waves", "o", "c");
export const ninth = make("ninth", "The Ninth Floor", "Film, 2025", "THE NINTH|FLOOR", "door", "v", "y");
export const kite = make("kite", "Kite Season", "Anime, 2026", "KITE|SEASON", "sun", "y", "o");
export const freight = make("freight", "Night Freight", "Film, 2024", "NIGHT|FREIGHT", "moon", "u", "y");
export const diner = make("diner", "Dead Calm Diner", "Series, 2026", "DEAD CALM|DINER", "door", "p", "l");
export const tide = make("tide", "Low Tide Club", "Series, 2025", "LOW TIDE|CLUB", "waves", "l", "u");
export const yard = make("yard", "Yard Lights", "Film, 2023", "YARD|LIGHTS", "city", "p", "y");
export const signal = make("signal", "Signal Hill", "Film, 2026", "SIGNAL|HILL", "rings", "o", "u");

export const films = [salt, freight, ninth, yard, signal, meridian];
export const animes = [kite, orbit, radio, diner, tide, harbour];

export const continuing = [
	{ title: radio, next: "Next: season 1, episode 5", watched: 4, total: 12 },
	{ title: harbour, next: "Next: season 2, episode 3", watched: 10, total: 24 },
	{ title: orbit, next: "Next: season 1, episode 41", watched: 40, total: 64 },
];

const names = ["Low water", "The manifest", "Fog rules", "Second crossing", "Salt ledger", "No signal", "Night tariff", "Landfall"];
export const season: Episode[] = names.map((name, i) => ({ number: i + 1, name, meta: i > 6 ? "Airs 12 Jan 2027" : "48 min", watched: i < 2, aired: i < 7 }));
export const longSeason: Episode[] = Array.from({ length: 64 }, (_, i) => ({ number: i + 1, name: `Transmission ${i + 1}`, meta: "24 min", watched: i < 40, aired: i < 60 }));
