/** S13: AniList file → review → library, on the sample catalogue with an injected map. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { createCatalog } from "../../apps/server/src/modules/catalog/catalog";
import { fixtureTitles } from "../../apps/server/src/modules/catalog/fixture-titles";
import { catalogMatcher } from "../../apps/server/src/modules/imports/matcher";
import { createImports } from "../../apps/server/src/modules/imports/service";
import { createTitles } from "../../apps/server/src/modules/titles/service";
import { createDb, type Db } from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { createTestDatabase } from "../support/db";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;
const asked: string[] = [];
const realFetch = globalThis.fetch;

beforeAll(async () => {
	database = await createTestDatabase();
	await migrateDatabase(database.url);
	db = createDb(database.url);
});
afterAll(async () => {
	await db.$client.end();
	await database.drop();
});
beforeEach(async () => {
	await db.execute(sql`delete from "user"`);
	await db.execute(
		sql`insert into "user" (id, name, email, email_verified, created_at, updated_at)
		values ('amy', 'Amy', 'amy@x.test', false, now(), now())`,
	);
	globalThis.fetch = ((input: RequestInfo | URL) => {
		asked.push(String(input instanceof Request ? input.url : input));
		return Promise.reject(new Error("no network in this test"));
	}) as typeof fetch;
});
afterEach(() => {
	globalThis.fetch = realFetch;
});

const film = fixtureTitles.find((t) => t.mediaType === "movie" && t.isAnime) as { id: number; name: string };
/** Paper Moon Radio: three seasons of eight. */
const show = 900_000_218;
const animeMap = {
	"1": { tv: show, s: 1 },
	"2": { tv: show, s: 2 },
	"3": { movie: [film.id] },
	"4": { tv: 1 },
};

const entry = (series_id: number, over: Record<string, unknown> = {}) => ({
	series_id,
	series_type: 0,
	status: 2,
	score: 70,
	progress: 8,
	notes: "",
	started_on: 0,
	finished_on: 0,
	...over,
});

function service() {
	const log = () => {};
	const now = () => Date.parse("2026-12-01T12:00:00Z");
	const catalog = createCatalog({ mode: "fixtures", log });
	const titles = createTitles({ db, source: catalog.details, log, now });
	return createImports({ db, match: catalogMatcher({ catalog, titles }), titles, log, now, animeMap });
}

async function upload(imports: ReturnType<typeof service>, ...lists: unknown[]) {
	const bytes = new TextEncoder().encode(JSON.stringify({ user: {}, lists }));
	const job = await imports.create("amy", "anilist", await imports.read("anilist", bytes, "gdpr.json"));
	await imports.work();
	return job.id;
}

const rows = async (query: ReturnType<typeof sql>) => (await db.execute(query)).rows;
const library = () =>
	rows(sql`select t.external_id as id, u.status, u.rating, u.notes, u.started_on, u.completed_on
		from user_titles u join titles t on t.id = u.title_id order by t.external_id`);
const watched = () =>
	rows(sql`select season_number as season, count(*)::int as n, min(episode_number) as first, max(episode_number) as last
		from episode_watches group by 1 order by 1`);

describe("AniList import", () => {
	test("S13.1 seasons of one show become one entry with episodes in each mapped season", async () => {
		const imports = service();
		const id = await upload(
			imports,
			entry(1, { score: 60, started_on: 20240110, finished_on: 20240301 }),
			entry(2, { status: 0, progress: 3, score: 90, notes: "so far" }),
			entry(3, { progress: 1, finished_on: 20250505 }),
			entry(99, { series_type: 1 }),
		);
		const job = await imports.get("amy", id);
		expect(job).toMatchObject({ source: "anilist", status: "review", counts: { total: 3, matched: 3, manga: 1 } });
		const { items } = await imports.items("amy", id, {});
		expect(items[1]?.row.anime?.place?.marks).toEqual([[2, 1, 3]]);
		expect(items[2]?.candidates[0]).toMatchObject({ name: film.name, mediaType: "movie" });
		expect(await library()).toEqual([]);

		const done = await imports.apply("amy", id, "keep");
		expect(done).toMatchObject({ status: "done", counts: { added: 2, updated: 0, unchanged: 0, merged: 1 } });
		expect(await library()).toEqual([
			{ id: film.id, status: "completed", rating: 7, notes: null, started_on: null, completed_on: "2025-05-05" },
			{ id: show, status: "watching", rating: 9, notes: "so far", started_on: "2024-01-10", completed_on: null },
		]);
		expect(await watched()).toEqual([
			{ season: 1, n: 8, first: 1, last: 8 },
			{ season: 2, n: 3, first: 1, last: 3 },
		]);
		await imports.apply("amy", id, "replace");
		expect((await watched()).length).toBe(2);
	});

	test("S13.1 keep leaves an existing entry and its episodes; replace adds them", async () => {
		const imports = service();
		const first = await upload(imports, entry(1, { status: 0, progress: 2 }));
		await imports.apply("amy", first, "keep");
		const second = await upload(imports, entry(1, { status: 4, progress: 5 }));
		await imports.apply("amy", second, "keep");
		expect((await library())[0]).toMatchObject({ status: "watching" });
		expect(await watched()).toEqual([{ season: 1, n: 2, first: 1, last: 2 }]);
		const third = await upload(imports, entry(1, { status: 4, progress: 5 }));
		await imports.apply("amy", third, "replace");
		expect((await library())[0]).toMatchObject({ status: "on_hold" });
		expect(await watched()).toEqual([{ season: 1, n: 5, first: 1, last: 5 }]);
	});

	test("S13.2 unmapped and unfindable entries stay listed with their link", async () => {
		const imports = service();
		const id = await upload(imports, entry(4), entry(555));
		const { items } = await imports.items("amy", id, { state: "unmatched" });
		// The page links to the entry from this id.
		expect(items.map((item) => item.row.anime?.id)).toEqual([4, 555]);
	});

	test("S13.2 a series found by hand gets no episodes in a guessed season", async () => {
		const imports = service();
		const id = await upload(imports, entry(555, { status: 0 }), entry(556, { status: 3 }));
		const picked = await imports.choose("amy", id, 1, { tmdbId: show, type: "tv" });
		expect(picked.row.anime?.place).toMatchObject({ marks: [], unknownSeason: true });
		await imports.choose("amy", id, 2, { tmdbId: film.id });
		await imports.apply("amy", id, "keep");
		expect((await library()).map((row) => [row.id, row.status])).toEqual([
			[film.id, "dropped"],
			[show, "watching"],
		]);
		expect(await watched()).toEqual([]);
	});

	test("S13.1 choosing the mapped series again keeps its season", async () => {
		const imports = service();
		const id = await upload(imports, entry(2, { status: 0, progress: 4 }));
		await imports.choose("amy", id, 1, { skip: true });
		const [item] = (await imports.items("amy", id, {})).items;
		const back = await imports.choose("amy", id, 1, { titleId: item?.candidates[0]?.titleId as string });
		expect(back.row.anime?.place?.marks).toEqual([[2, 1, 4]]);
	});

	test("S13.4 no request is made to any AniList host", async () => {
		asked.length = 0;
		const imports = service();
		const id = await upload(imports, entry(1), entry(555));
		await imports.apply("amy", id, "keep");
		expect(asked.filter((url) => url.includes("anilist"))).toEqual([]);
		// And no server code could: it holds no AniList address at all.
		const found: string[] = [];
		const root = `${import.meta.dir}/../../apps/server/src`;
		for await (const path of new Bun.Glob("**/*.ts").scan(root)) {
			const urls = (await Bun.file(`${root}/${path}`).text()).match(/[\w.-]*anilist\.co\b[^\s"'`]*/g) ?? [];
			found.push(...urls.map((url) => `${path} ${url}`));
		}
		expect(found).toEqual([]);
	});
});
