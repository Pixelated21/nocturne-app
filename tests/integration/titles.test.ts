/** S05: title, season and provider pages, their refresh rules and the purge job. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { createApp } from "../../apps/server/src/app";
import { createCatalog } from "../../apps/server/src/modules/catalog/catalog";
import { createTitles, titleReferences } from "../../apps/server/src/modules/titles/service";
import { createDb, type Db } from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { createTestDatabase } from "../support/db";
import { fakeKeys, startFakeTmdb } from "../support/fake-tmdb";

const fake = startFakeTmdb();
const day = 86_400_000;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;

beforeAll(async () => {
	database = await createTestDatabase();
	await migrateDatabase(database.url);
	db = createDb(database.url);
});
afterAll(async () => {
	fake.stop();
	await db.$client.end();
	await database.drop();
});
beforeEach(async () => {
	fake.seen.length = 0;
	fake.state.behave = undefined;
	fake.state.delayMs = 0;
	await db.execute(sql`delete from user_titles`);
	await db.execute(sql`delete from titles`);
	await db.execute(sql`delete from "user"`);
});

const unused = async () => Promise.reject(new Error("unused"));

function api({
	mode = "live",
	key = fakeKeys.v3,
}: {
	mode?: "live" | "fixtures";
	key?: string;
} = {}) {
	const logs: Record<string, unknown>[] = [];
	const limited: { key: string; max: number }[] = [];
	const log = (entry: Record<string, unknown>) => logs.push(entry);
	let time = Date.UTC(2026, 11, 1);
	const now = () => time;
	const catalog = createCatalog({
		mode,
		apiKey: key,
		apiUrl: fake.url,
		timeoutMs: 200,
		now,
		log,
	});
	const titles = createTitles({ db, source: catalog.details, now, log });
	const app = createApp({
		account: {} as never,
		version: "it",
		publicOrigin: "http://localhost:3001",
		catalog,
		titles,
		tracking: {} as never,
		reviews: {} as never,
		lists: {} as never,
		friends: {} as never,
		activity: {} as never,
		notifications: {} as never,
		imports: {} as never,
		demo: {} as never,
		parties: {} as never,
		room: {} as never,
		ice: {} as never,
		limiter: {
			refund: async () => {},
			consume: async (bucket, { max }) => {
				limited.push({ key: bucket, max });
				return { allowed: true, retryAfter: null };
			},
		},
		pingDatabase: async () => {},
		authHandler: async () => new Response(),
		getSession: async (headers) =>
			headers.get("cookie") ? { user: { id: "u1", name: "n", email: "u1@x.test" } } : null,
		profiles: {
			me: (async () => ({ profile: { region: "JM" } })) as never,
			update: unused,
			isHandleAvailable: unused,
		},
		log,
	});
	const get = async (path: string, headers: Record<string, string> = {}) => {
		const response = await app.handle(
			new Request(`http://localhost/api/catalog/titles${path}`, { headers }),
		);
		return { status: response.status, body: JSON.parse(await response.text()) };
	};
	return { get, titles, logs, limited, advance: (ms: number) => (time += ms) };
}

const rows = async (query: string) =>
	(await db.execute(sql.raw(query))).rows as Record<string, unknown>[];
const count = async (table: string) =>
	Number((await rows(`select count(*) as n from ${table}`))[0]?.n);
const calls = (path: string) => fake.seen.filter((seen) => seen.path === path).length;
const broken = () => new Response("down", { status: 500 });

async function track(titleId: string) {
	await db.execute(sql`insert into "user" (id, name, email) values ('u1', 'n', 'u1@x.test')`);
	await db.execute(
		sql`insert into user_titles (user_id, title_id, status) values ('u1', ${titleId}, 'want')`,
	);
}

describe("S05.1 titles and seasons", () => {
	test("S05.1 a series lists its seasons and season 1 returns its own stored episodes (K7)", async () => {
		const { get } = api();
		const title = await get("/tv/1396");
		expect(title.status).toBe(200);
		expect(title.body.name).toBe("The Chemistry Series");
		expect(title.body.seasons.map((s: { number: number }) => s.number)).toEqual([1, 2]);

		const one = await get("/tv/1396/seasons/1");
		expect(one.body.episodes.map((e: { name: string }) => e.name)).toEqual([
			"Pilot",
			"Second",
			"Later",
		]);
		expect(one.body.episodes.map((e: { aired: boolean }) => e.aired)).toEqual([true, true, false]);
		const two = await get("/tv/1396/seasons/2");
		expect(two.body.episodes).toHaveLength(30);
		expect(await count("episodes")).toBe(33);
	});

	test("a film and a series with one number are two stored titles", async () => {
		const { get } = api();
		expect((await get("/movie/1396")).body.name).toBe("The Mirror Film");
		expect((await get("/tv/1396")).body.name).toBe("The Chemistry Series");
		expect(await count("titles")).toBe(2);
	});

	test("unknown titles and seasons are 404, bad input is 422, and reads are limited by address", async () => {
		const { get, limited } = api();
		expect((await get("/movie/999999")).status).toBe(404);
		expect((await get("/tv/1396/seasons/9")).status).toBe(404);
		expect((await get("/movie/1396/seasons/1")).status).toBe(404);
		expect((await get("/book/1")).status).toBe(422);
		expect((await get("/tv/-1")).status).toBe(422);
		expect((await get("/tv/1396/providers?region=usa")).status).toBe(422);
		expect(limited[0]).toEqual({ key: "title-ip:unknown", max: 120 });
	});

	test("sample mode serves invented seasons, including one long enough for the number grid", async () => {
		const { get } = api({ mode: "fixtures" });
		expect((await get("/tv/900000219")).body.source).toBe("fixture");
		expect((await get("/tv/900000219/seasons/1")).body.episodes.length).toBeGreaterThan(26);
		expect((await get("/movie/1396")).status).toBe(404);
		expect(fake.seen).toHaveLength(0);
	});
});

describe("S05.2 providers", () => {
	test("S05.2 series use the series provider endpoint (K4)", async () => {
		const { get } = api();
		const series = await get("/tv/1396/providers");
		expect(series.body.region).toBe("US");
		expect(series.body.providers.map((p: { name: string }) => p.name)).toEqual([
			"Series Stream",
			"Series Store",
		]);
		expect(calls("/tv/1396/watch/providers")).toBe(1);
		expect(calls("/movie/1396/watch/providers")).toBe(0);
		const film = await get("/movie/1396/providers");
		expect(film.body.providers[0].name).toBe("Film Stream");
	});

	test("S05.2 none in the region is stored, shown as empty, and expires after 24 h (K4)", async () => {
		const { get, advance, titles } = api();
		expect((await get("/tv/1396/providers?region=JM")).body).toEqual({
			region: "JM",
			link: null,
			providers: [],
		});
		expect(await count("provider_fetches")).toBe(1);
		await get("/tv/1396/providers?region=JM");
		expect(calls("/tv/1396/watch/providers")).toBe(1);

		advance(day + 1);
		await get("/tv/1396/providers?region=JM");
		await titles.settled();
		expect(calls("/tv/1396/watch/providers")).toBe(2);
	});
});

test("providers default to the signed-in user's region", async () => {
	const { get } = api();
	expect((await get("/tv/1396/providers", { cookie: "u=1" })).body.region).toBe("JM");
	expect((await get("/tv/1396/providers")).body.region).toBe("US");
});

describe("S05.3 concurrent first views", () => {
	test("S05.3 ten concurrent first views create one title row and no duplicate providers (K5)", async () => {
		const { get } = api();
		fake.state.delayMs = 40;
		const answers = await Promise.all(
			Array.from({ length: 10 }, () =>
				Promise.all([get("/tv/1396"), get("/tv/1396/providers"), get("/tv/1396/seasons/1")]),
			),
		);
		expect(answers.flat().map((a) => a.status)).toEqual(Array(30).fill(200));
		expect(await count("titles")).toBe(1);
		expect(await count("title_providers")).toBe(2);
		expect(await count("episodes")).toBe(3);
		expect(calls("/tv/1396")).toBe(1);
		expect(calls("/tv/1396/watch/providers")).toBe(1);
		expect(calls("/tv/1396/season/1")).toBe(1);
	});

	test("two servers racing on one database still leave one row each", async () => {
		const [a, b] = [api(), api()];
		await Promise.all([a.get("/tv/1396/providers"), b.get("/tv/1396/providers")]);
		expect(await count("titles")).toBe(1);
		expect(await count("title_providers")).toBe(2);
	});
});

describe("S05.4 stale data", () => {
	test("S05.4 a stale title is served at once and refreshed after", async () => {
		const { get, advance, titles } = api();
		await get("/movie/1396");
		advance(day + 1);
		fake.state.behave = (_request, seen) =>
			seen.path === "/movie/1396" ? Response.json({ id: 1396, title: "Renamed Film" }) : undefined;
		fake.state.delayMs = 0;
		expect((await get("/movie/1396")).body.name).toBe("The Mirror Film");
		await titles.settled();
		expect((await get("/movie/1396")).body.name).toBe("Renamed Film");
	});

	test("S05.4 an upstream failure keeps the old data", async () => {
		const { get, advance, titles } = api();
		await get("/tv/1396");
		await get("/tv/1396/seasons/1");
		await get("/tv/1396/providers");
		advance(2 * day);
		fake.state.behave = broken;
		for (let i = 0; i < 2; i++) {
			expect((await get("/tv/1396")).body.name).toBe("The Chemistry Series");
			expect((await get("/tv/1396/seasons/1")).body.episodes).toHaveLength(3);
			expect((await get("/tv/1396/providers")).body.providers).toHaveLength(2);
			await titles.settled();
		}
	});

	test("with nothing stored a failure is 503, and without a key stored rows are still served", async () => {
		await api().get("/movie/1396");
		const down = api({ key: "" });
		expect((await down.get("/movie/1396")).body.name).toBe("The Mirror Film");
		expect((await down.get("/tv/1396")).status).toBe(503);
		fake.state.behave = broken;
		expect((await api().get("/tv/1396")).status).toBe(503);
		expect(await count("titles")).toBe(1);
	});
});

describe("S05.5 the refresh and purge job", () => {
	test("S05.5 at 150 days a referenced title refreshes and an unreferenced one is deleted", async () => {
		const { get, advance, titles } = api();
		const kept = (await get("/tv/1396")).body.id;
		await get("/movie/1396");
		await get("/tv/1396/seasons/1");
		await get("/tv/1396/providers");
		await track(kept);

		advance(149 * day);
		await titles.retain();
		expect(await count("titles")).toBe(2);
		expect(calls("/tv/1396")).toBe(1);

		advance(day);
		await titles.retain();
		expect(calls("/tv/1396")).toBe(2);
		expect((await rows("select id from titles")).map((r) => r.id)).toEqual([kept]);
		// Episodes and providers this old are dropped and fetched again when next viewed.
		expect(await count("episodes")).toBe(0);
		expect(await count("title_providers")).toBe(0);
		expect((await get("/tv/1396/seasons/1")).body.episodes).toHaveLength(3);
	});

	test("S05.5 at 170 days without a refresh the content is cleared and tracking survives", async () => {
		const { get, advance, titles } = api();
		const id = (await get("/tv/1396")).body.id;
		await get("/tv/1396/seasons/1");
		await track(id);
		fake.state.behave = broken;

		advance(169 * day);
		await titles.retain();
		expect((await rows("select name, purged_at from titles"))[0]?.name).toBe(
			"The Chemistry Series",
		);

		advance(day);
		await titles.retain();
		const row = (await rows("select * from titles"))[0];
		expect(row).toMatchObject({
			name: "",
			overview: "",
			poster_path: null,
			release_date: null,
			genres: [],
		});
		expect(row?.purged_at).not.toBeNull();
		expect(await count("seasons")).toBe(0);
		expect(await count("user_titles")).toBe(1);

		const shown = await get("/tv/1396");
		expect(shown.status).toBe(200);
		expect(shown.body).toMatchObject({
			id,
			unavailable: true,
			name: "",
			seasons: [],
		});

		fake.state.behave = undefined;
		expect((await get("/tv/1396")).body).toMatchObject({
			unavailable: false,
			name: "The Chemistry Series",
		});
	});

	test("data 170 days old is never served, even before the job has run", async () => {
		const { get, advance } = api();
		await get("/movie/1396");
		advance(170 * day);
		fake.state.behave = broken;
		expect((await get("/movie/1396")).body).toMatchObject({
			unavailable: true,
			name: "",
		});
	});

	test("purging everything from TMDB clears tracked titles and deletes the rest", async () => {
		const { get, titles } = api();
		await track((await get("/tv/1396")).body.id);
		await get("/movie/1396/providers");
		expect(await titles.purgeAll()).toEqual({ cleared: 1, deleted: 1 });
		expect((await rows("select name from titles"))[0]?.name).toBe("");
		expect(await count("title_providers")).toBe(0);
		expect(await count("user_titles")).toBe(1);
	});

	test("scripts/purge-tmdb.ts refuses without --yes and purges with it", async () => {
		await api().get("/movie/1396");
		const run = (...args: string[]) =>
			Bun.spawn([process.execPath, "scripts/purge-tmdb.ts", ...args], {
				env: { PATH: process.env.PATH ?? "", DATABASE_URL: database.url },
				stdout: "pipe",
				stderr: "pipe",
			}).exited;
		expect(await run()).toBe(1);
		expect(await count("titles")).toBe(1);
		expect(await run("--yes")).toBe(0);
		expect(await count("titles")).toBe(0);
	});

	test("every table that points at a title is known to the job", async () => {
		const found = await rows(
			"select distinct conrelid::regclass::text as name from pg_constraint where contype = 'f' and confrelid = 'titles'::regclass",
		);
		const owned = ["seasons", "title_providers", "provider_fetches"];
		expect(
			found
				.map((r) => String(r.name))
				.filter((n) => !owned.includes(n))
				.sort(),
		).toEqual([...titleReferences].sort());
	});
});

describe("stage artwork (design system 2.0.0)", () => {
	const images = "https://image.tmdb.org/t/p/w1280";

	test("only textless backdrops are stored, the second as the still", async () => {
		const { titles } = api();
		const title = await titles.title("movie", 2);
		expect(title.backdrop).toBe(`${images}/best.jpg`);
		expect(title.still).toBe(`${images}/second.jpg`);
		expect(fake.seen.at(-1)?.params.get("include_image_language")).toBe("null");
	});

	test("a row cached before the rule is checked again, and shows no art if that fails", async () => {
		const { titles } = api();
		await titles.title("movie", 2);
		const old = sql`update titles set art_version = 0, backdrop_path = '/lettered.jpg'`;

		await db.execute(old);
		fake.state.behave = () => new Response(null, { status: 500 });
		const failed = await titles.title("movie", 2);
		expect(failed.name).toBe("Western Cartoon Film");
		expect(failed.backdrop).toBeNull();

		fake.state.behave = undefined;
		expect((await titles.title("movie", 2)).backdrop).toBe(`${images}/best.jpg`);
	});
});
