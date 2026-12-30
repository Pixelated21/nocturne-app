import { SQL } from "bun";
import { afterAll, beforeEach, describe, expect, test } from "bun:test";

import { createApp } from "../../apps/server/src/app";
import { createCatalog } from "../../apps/server/src/modules/catalog/catalog";
import { fakeKeys, startFakeTmdb } from "../support/fake-tmdb";
import { startStack } from "../support/server";

const fake = startFakeTmdb({ hangMs: 400 });
afterAll(() => fake.stop());
beforeEach(() => {
	fake.seen.length = 0;
	fake.state.behave = undefined;
	fake.state.delayMs = 0;
});

const unused = async () => Promise.reject(new Error("unused"));

type Options = { key?: string; mode?: "live" | "fixtures"; apiUrl?: string };

function api({ key = fakeKeys.v3, mode = "live", apiUrl = fake.url }: Options = {}) {
	const logs: Record<string, unknown>[] = [];
	const limited: { key: string; max: number }[] = [];
	const log = (entry: Record<string, unknown>) => logs.push(entry);
	let now = 1_000_000;
	const catalog = createCatalog({
		mode,
		apiKey: key,
		apiUrl,
		timeoutMs: 100,
		now: () => now,
		log,
	});
	const app = createApp({
		account: {} as never,
		version: "it",
		publicOrigin: "http://localhost:3001",
		catalog,
		titles: {} as never,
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
			headers.get("cookie") === "u=1" ? { user: { id: "u1", name: "n", email: "e@x.test" } } : null,
		profiles: { me: unused, update: unused, isHandleAvailable: unused },
		log,
	});
	const get = async (path: string, headers: Record<string, string> = {}) => {
		const response = await app.handle(new Request(`http://localhost${path}`, { headers }));
		const text = await response.text();
		return {
			status: response.status,
			headers: response.headers,
			text,
			body: JSON.parse(text),
		};
	};
	return { get, logs, limited, advance: (ms: number) => (now += ms) };
}

type Item = {
	mediaType: string;
	id: number;
	name: string;
	isAnime: boolean;
	source: string;
};
const names = (items: Item[]) => items.map((item) => item.name);

describe("S04.1 live mode", () => {
	test("S04.1 a movie and a series with the same number stay two titles (K1)", async () => {
		const { get } = api();
		const { status, body } = await get("/api/catalog/search?q=mirror");
		expect(status).toBe(200);
		const same = (body.items as Item[]).filter((item) => item.id === 1396);
		expect(same.map((item) => [item.mediaType, item.name])).toEqual([
			["movie", "The Mirror Film"],
			["tv", "The Chemistry Series"],
		]);
		const films = await get("/api/catalog/browse?type=movie");
		const series = await get("/api/catalog/browse?type=tv");
		expect(names(films.body.items)).toContain("The Mirror Film");
		expect(names(films.body.items)).not.toContain("The Chemistry Series");
		expect(names(series.body.items)).toContain("The Chemistry Series");
	});

	test("people and adult results are dropped and include_adult is false", async () => {
		const { get } = api();
		const { body } = await get("/api/catalog/search?q=mirror");
		expect(names(body.items)).not.toContain("A Person");
		expect(names(body.items)).not.toContain("Adult Film");
		expect(fake.seen[0]?.params.get("include_adult")).toBe("false");
	});

	test("a v3 key is sent as api_key and never as a header", async () => {
		await api().get("/api/catalog/trending?type=movie");
		expect(fake.seen[0]?.params.get("api_key")).toBe(fakeKeys.v3);
		expect(fake.seen[0]?.authorization).toBeNull();
	});

	test("a read token is sent as a Bearer header and never in the URL", async () => {
		const { status } = await api({ key: fakeKeys.bearer }).get("/api/catalog/trending?type=movie");
		expect(status).toBe(200);
		expect(fake.seen[0]?.authorization).toBe(`Bearer ${fakeKeys.bearer}`);
		expect(fake.seen[0]?.params.has("api_key")).toBe(false);
	});

	test("browse sends the filters and page upstream", async () => {
		const { get } = api();
		const { body } = await get(
			"/api/catalog/browse?type=movie&genre=18&year=2024&sort=rating&page=2",
		);
		expect(body).toMatchObject({ page: 2, totalPages: 3 });
		const params = fake.seen[0]?.params;
		expect(fake.seen[0]?.path).toBe("/discover/movie");
		expect(params?.get("with_genres")).toBe("18");
		expect(params?.get("primary_release_year")).toBe("2024");
		expect(params?.get("sort_by")).toBe("vote_average.desc");
		expect(params?.get("page")).toBe("2");
	});

	test("bad parameters are 422 and make no upstream call", async () => {
		const { get } = api();
		for (const path of [
			"/api/catalog/search?q=a",
			`/api/catalog/search?q=${"a".repeat(101)}`,
			"/api/catalog/search?q=%20%20a%20",
			"/api/catalog/browse?type=book",
			"/api/catalog/browse?type=movie&page=0",
			"/api/catalog/browse?type=movie&page=501",
			"/api/catalog/browse?type=movie&extra=1",
			"/api/catalog/trending",
		]) {
			expect({ path, status: (await get(path)).status }).toEqual({
				path,
				status: 422,
			});
		}
		expect(fake.seen).toHaveLength(0);
	});

	test("search and browse are limited per address for visitors and per user when signed in", async () => {
		const { get, limited } = api();
		await get("/api/catalog/search?q=mirror");
		await get("/api/catalog/browse?type=movie", { cookie: "u=1" });
		expect(limited[0]?.key).toStartWith("catalog-ip:");
		expect(limited[0]?.max).toBe(60);
		expect(limited[1]).toEqual({ key: "catalog-user:u1", max: 120 });
	});
});

describe("S04.2 nothing found and upstream failure", () => {
	test("S04.2 zero results is an empty result, never a fixture (K3)", async () => {
		const { status, body } = await api().get("/api/catalog/search?q=nothing");
		expect(status).toBe(200);
		expect(body).toEqual({ items: [], page: 1, totalPages: 0, source: "tmdb" });
	});

	test("S04.2 a 500, a timeout, a 429 and a malformed body are each 503, never an empty result (K3)", async () => {
		for (const q of ["boom", "hang", "ratelimit", "garbled"]) {
			fake.state.behave = q === "garbled" ? () => Response.json({ oops: true }) : undefined;
			const { status, body, headers } = await api().get(`/api/catalog/search?q=${q}`);
			expect({ q, status, code: body.error.code }).toEqual({
				q,
				status: 503,
				code: "CATALOG_UNAVAILABLE",
			});
			expect(body.items).toBeUndefined();
			if (q === "ratelimit") expect(headers.get("retry-after")).toBe("1");
		}
	});

	test("a 500 is retried once; a 429 is not and pauses calls for Retry-After", async () => {
		const { get, advance } = api();
		await get("/api/catalog/search?q=boom");
		expect(fake.seen).toHaveLength(2);
		fake.seen.length = 0;
		await get("/api/catalog/search?q=ratelimit");
		expect((await get("/api/catalog/search?q=other")).status).toBe(503);
		expect(fake.seen).toHaveLength(1);
		advance(1001);
		expect((await get("/api/catalog/search?q=other")).status).toBe(200);
	});

	test("a failure is not cached", async () => {
		const { get } = api();
		fake.state.behave = () => new Response("no", { status: 500 });
		expect((await get("/api/catalog/search?q=mirror")).status).toBe(503);
		fake.state.behave = undefined;
		expect((await get("/api/catalog/search?q=mirror")).status).toBe(200);
	});
});

describe("S04.3 live mode with no key", () => {
	test("S04.3 catalogue endpoints are 503 CATALOG_UNAVAILABLE and /ready says down", async () => {
		const { get } = api({ key: "" });
		for (const path of ["trending?type=movie", "browse?type=tv", "search?q=mirror"]) {
			const { status, body } = await get(`/api/catalog/${path}`);
			expect({ status, code: body.error.code }).toEqual({
				status: 503,
				code: "CATALOG_UNAVAILABLE",
			});
		}
		expect((await get("/api/ready")).body.catalog).toBe("down");
		expect(fake.seen).toHaveLength(0);
	});

	test("S04.3 the real server starts without a key and keeps running", async () => {
		const stack = await startStack({
			CATALOG_MODE: "live",
			TMDB_API_URL: fake.url,
		});
		try {
			const headers = { "x-real-ip": "203.0.113.5" };
			expect((await stack.call("/api/catalog/search?q=mirror", { headers })).status).toBe(503);
			const ready = await stack.call("/api/ready", { headers });
			expect((await ready.json()) as object).toMatchObject({ catalog: "down" });
			expect((await stack.call("/api/health")).status).toBe(200);
		} finally {
			await stack.stop();
		}
	});
});

describe("S04.4 anime", () => {
	test("S04.4 anime is only Japanese-language animation, films and series", async () => {
		const { get } = api();
		for (const path of ["browse?type=anime", "trending?type=anime", "search?q=ink&type=anime"]) {
			const { body } = await get(`/api/catalog/${path}`);
			expect(names(body.items).sort()).toEqual(["Tokyo Ink Film", "Tokyo Ink Series"]);
		}
		const discover = fake.seen.filter((call) => call.path.startsWith("/discover/"));
		expect(discover[0]?.params.get("with_genres")).toBe("16");
		expect(discover[0]?.params.get("with_original_language")).toBe("ja");
	});

	test("S04.4 other animation is not labelled anime", async () => {
		const { body } = await api().get("/api/catalog/search?q=cartoon");
		const flags = Object.fromEntries(
			(body.items as Item[]).map((item) => [item.name, item.isAnime]),
		);
		expect(flags["Western Cartoon Film"]).toBe(false);
		expect(flags["Western Cartoon Series"]).toBe(false);
		expect(flags["Japanese Drama Film"]).toBe(false);
		expect(flags["Tokyo Ink Series"]).toBe(true);
	});

	test("anime comes from TMDB alone: no AniList request exists to fail (K6)", async () => {
		await api().get("/api/catalog/browse?type=anime");
		expect(fake.seen.map((call) => call.path).sort()).toEqual(["/discover/movie", "/discover/tv"]);
		for await (const file of new Bun.Glob("apps/server/src/**/*.ts").scan(".")) {
			expect(await Bun.file(file).text()).not.toContain("anilist.co");
		}
	});
});

describe("S04.5 shared calls and no writes", () => {
	test("S04.5 20 identical concurrent searches cause one upstream call", async () => {
		const { get } = api();
		fake.state.delayMs = 50;
		const answers = await Promise.all(
			Array.from({ length: 20 }, () => get("/api/catalog/search?q=mirror")),
		);
		expect(answers.every((answer) => answer.status === 200)).toBe(true);
		expect(fake.seen).toHaveLength(1);
	});

	test("answers are cached: search 10 minutes, browse and trending 1 hour", async () => {
		const { get, advance } = api();
		const all = async () => {
			await get("/api/catalog/search?q=mirror");
			await get("/api/catalog/browse?type=movie");
			await get("/api/catalog/trending?type=movie");
		};
		await all();
		advance(9 * 60_000);
		await all();
		expect(fake.seen).toHaveLength(3);
		advance(2 * 60_000);
		await all();
		expect(fake.seen).toHaveLength(4);
		advance(50 * 60_000);
		await all();
		expect(fake.seen).toHaveLength(7);
	});

	test("S04.5 anonymous searching writes no rows beyond the rate limit count (K8)", async () => {
		const stack = await startStack({
			CATALOG_MODE: "live",
			TMDB_API_URL: fake.url,
			TMDB_API_KEY: fakeKeys.v3,
		});
		const sql = new SQL(stack.database.url);
		const counts = async () => {
			const tables = (await sql`
				select table_schema as schema, table_name as name from information_schema.tables
				where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')
			`) as { schema: string; name: string }[];
			const result: Record<string, number> = {};
			for (const { schema, name } of tables) {
				if (name === "rate_limits") continue;
				const [row] = await sql.unsafe(`select count(*)::int as n from "${schema}"."${name}"`);
				result[`${schema}.${name}`] = row.n;
			}
			return result;
		};
		try {
			const before = await counts();
			expect(Object.keys(before).length).toBeGreaterThan(3);
			for (const q of ["mirror", "nothing", "ink"]) {
				const response = await stack.call(`/api/catalog/search?q=${q}`, {
					headers: { "x-real-ip": "203.0.113.6" },
				});
				expect(response.status).toBe(200);
			}
			expect(await counts()).toEqual(before);
		} finally {
			await sql.end();
			await stack.stop();
		}
	});
});

describe("S04.6 the key stays secret", () => {
	test("S04.6 the key is in no log and no response, for both key kinds", async () => {
		for (const key of [fakeKeys.v3, fakeKeys.bearer]) {
			const failures: ((request: Request) => Response)[] = [
				(request) =>
					new Response(`echo ${request.url} ${request.headers.get("authorization")}`, {
						status: 500,
					}),
				(request) => new Response(`echo ${request.url}`, { status: 401 }),
				(request) => new Response(`not json ${request.url}`),
			];
			const seenText: string[] = [];
			for (const failure of failures) {
				const { get, logs } = api({ key });
				fake.state.behave = failure;
				const answer = await get("/api/catalog/search?q=mirror");
				expect(answer.status).toBe(503);
				expect(logs.length).toBeGreaterThan(0);
				seenText.push(answer.text, JSON.stringify(logs));
			}
			// Nothing listening: the runtime's own network error carries the URL.
			const { get, logs } = api({ key, apiUrl: "http://127.0.0.1:1/3" });
			const answer = await get("/api/catalog/search?q=mirror");
			expect(answer.status).toBe(503);
			seenText.push(answer.text, JSON.stringify(logs));
			expect(seenText.join("\n")).not.toContain(key);
		}
	});
});

describe("catalogue rate limit on the real server", () => {
	test("the 61st anonymous request a minute from one address is 429; another address is unaffected", async () => {
		const stack = await startStack();
		try {
			const get = (address: string) =>
				stack.call("/api/catalog/trending?type=movie", {
					headers: { "x-real-ip": address },
				});
			for (let n = 0; n < 60; n++) expect((await get("203.0.113.61")).status).toBe(200);
			const blocked = await get("203.0.113.61");
			expect(blocked.status).toBe(429);
			expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
			expect((await get("203.0.113.62")).status).toBe(200);
		} finally {
			await stack.stop();
		}
	});
});

describe("fixtures mode", () => {
	test("about 60 invented titles with their own art, marked as fixtures, with no TMDB id (K2)", async () => {
		const { get } = api({ mode: "fixtures" });
		const items: (Item & { poster: string })[] = [];
		for (const type of ["movie", "tv"]) {
			for (let page = 1; ; page++) {
				const { body } = await get(`/api/catalog/browse?type=${type}&page=${page}`);
				expect(body.source).toBe("fixture");
				items.push(...body.items);
				if (page >= body.totalPages) break;
			}
		}
		expect(items.length).toBeGreaterThanOrEqual(58);
		expect(new Set(items.map((item) => `${item.mediaType}:${item.id}`)).size).toBe(items.length);
		for (const item of items) {
			expect(item.source).toBe("fixture");
			// Far outside TMDB's numbering, so a fixture can never turn into another work.
			expect(item.id).toBeGreaterThan(900_000_000);
			expect(item.poster).toStartWith("/art/fixtures/");
			expect(await Bun.file(`apps/web/public${item.poster}`).exists()).toBe(true);
		}
		expect(fake.seen).toHaveLength(0);
	});

	test("search, anime and nothing found work without TMDB", async () => {
		const { get } = api({ mode: "fixtures" });
		expect((await get("/api/catalog/search?q=meridian")).body.items[0].name).toBe("Red Meridian");
		expect((await get("/api/catalog/search?q=zzzzzz")).body.items).toEqual([]);
		const anime = (await get("/api/catalog/browse?type=anime")).body.items as Item[];
		expect(anime.length).toBeGreaterThan(0);
		expect(anime.every((item) => item.isAnime)).toBe(true);
		expect((await get("/api/catalog/trending?type=movie")).body.items.length).toBeGreaterThan(5);
	});
});
