/** S11: the import engine and upload API (ARCHITECTURE.md §5.4, §11.1). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

import { createApp } from "../../apps/server/src/app";
import { createLimiter } from "../../apps/server/src/http/rate-limit";
import { createActivity } from "../../apps/server/src/modules/activity/service";
import { createCatalog } from "../../apps/server/src/modules/catalog/catalog";
import { createFriends } from "../../apps/server/src/modules/friends/service";
import { unavailable } from "../../apps/server/src/modules/catalog/tmdb-client";
import { catalogMatcher } from "../../apps/server/src/modules/imports/matcher";
import { sampleLetterboxd } from "../../apps/server/src/modules/imports/sample";
import { createImports } from "../../apps/server/src/modules/imports/service";
import type { ImportRow, Matcher } from "../../apps/server/src/modules/imports/types";
import { createLists } from "../../apps/server/src/modules/lists/service";
import { createNotifications } from "../../apps/server/src/modules/notifications/service";
import { createProfileService } from "../../apps/server/src/modules/profile/service";
import { createReviews } from "../../apps/server/src/modules/reviews/service";
import { createTitles } from "../../apps/server/src/modules/titles/service";
import { createTracking } from "../../apps/server/src/modules/tracking/service";
import { createDb, type Db } from "../../packages/db/src/index";
import { migrateDatabase } from "../../packages/db/src/migrate";
import { createTestDatabase } from "../support/db";
import { cookieOf, origin, serverEnv, spawnServer } from "../support/server";
import { zip } from "../support/zip";

const day = 86_400_000;
let database: Awaited<ReturnType<typeof createTestDatabase>>;
let db: Db;

beforeAll(async () => {
	database = await createTestDatabase();
	await migrateDatabase(database.url);
	db = createDb(database.url);
});
afterAll(async () => {
	await db.$client.end();
	await database.drop();
});

const people = { amy: "user", bob: "user", d1: "demo" } as const;
type Person = keyof typeof people;

beforeEach(async () => {
	await db.execute(sql`delete from "user"`);
	await db.execute(sql`delete from rate_limits`);
	for (const [id, kind] of Object.entries(people)) {
		await db.execute(
			sql`insert into "user" (id, name, email, email_verified, created_at, updated_at)
			values (${id}, ${`Name ${id}`}, ${`${id}@x.test`}, false, now(), now())`,
		);
		await db.execute(
			sql`insert into user_profile (user_id, kind, handle) values (${id}, ${kind}, ${`h_${id}`})`,
		);
	}
});

const unmatched: Matcher = async () => ({ state: "unmatched", titleId: null, candidates: [] });
const header = "Date,Name,Year,Letterboxd URI";
const films = (count: number) =>
	`${header}\n${Array.from({ length: count }, (_, i) => `2026-01-02,Film ${i},1995,u${i}`).join("\n")}\n`;

type Json = Record<string, any>;

const form = (content: string | Uint8Array, filename = "watched.csv", extra: Record<string, string> = {}) => {
	const data = new FormData();
	data.set("source", "letterboxd");
	data.set("file", new File([content as BlobPart], filename));
	for (const [key, value] of Object.entries(extra)) data.set(key, value);
	return data;
};

function api({ match = unmatched }: { match?: Matcher } = {}) {
	const clock = { now: Date.parse("2026-06-01T12:00:00Z") };
	const now = () => clock.now;
	const log = () => {};
	const catalog = createCatalog({ mode: "fixtures", log });
	const titles = createTitles({ db, source: catalog.details, log, now });
	const imports = createImports({ db, match, titles, log, now });
	const app = createApp({
		account: {} as never,
		version: "it",
		publicOrigin: origin,
		catalog,
		titles,
		tracking: createTracking({ db, titles, now }),
		reviews: createReviews({ db, now }),
		lists: createLists({ db, now }),
		friends: createFriends({ db, now }),
		activity: createActivity({ db }),
		notifications: createNotifications({ db, now }),
		imports,
		demo: {} as never,
		parties: {} as never,
		room: {} as never,
		ice: {} as never,
		limiter: createLimiter(db),
		pingDatabase: async () => {},
		authHandler: async () => new Response(),
		getSession: async (headers) => {
			const id = headers.get("cookie");
			return id ? { user: { id, name: `Name ${id}`, email: `${id}@x.test` } } : null;
		},
		profiles: createProfileService(db),
		log,
	});

	const send = async (request: Request) => {
		const response = await app.handle(request);
		return { status: response.status, body: JSON.parse(await response.text()) as Json };
	};
	const get = (path: string, user: Person | null = "amy") =>
		send(new Request(`http://localhost/api${path}`, { headers: user ? { cookie: user } : {} }));
	const upload = (body: BodyInit, user: Person | null = "amy", headers: Record<string, string> = {}) =>
		send(
			new Request("http://localhost/api/imports", {
				method: "POST",
				headers: { origin, ...(user && { cookie: user }), ...headers },
				body,
			}),
		);

	const write = (method: string, path: string, body: unknown, user: Person | null = "amy") =>
		send(
			new Request(`http://localhost/api${path}`, {
				method,
				headers: { origin, "content-type": "application/json", ...(user && { cookie: user }) },
				body: JSON.stringify(body),
			}),
		);

	return { clock, get, upload, write, imports, titles };
}

const count = async (table: "import_jobs" | "import_items") =>
	Number((await db.execute(sql.raw(`select count(*) as n from ${table}`))).rows[0]?.n);

describe("upload and progress", () => {
	test("S11.1 the job holds exactly what the file says (D7)", async () => {
		const { upload, get, imports } = api();
		const data = zip([
			{ name: "watched.csv", data: `${header}\n2026-01-02,Heat,1995,a\n` },
			{ name: "watchlist.csv", data: `${header}\n2026-01-02,Ran,1985,b\n` },
		]);
		const created = await upload(form(data, "letterboxd.zip"));
		expect(created.status).toBe(200);
		expect(created.body).toMatchObject({
			source: "letterboxd",
			status: "uploaded",
			counts: { total: 2, pending: 2, unmatched: 0, ignoredRows: 0 },
		});

		await imports.work();
		const job = await get(`/imports/${created.body.id}`);
		expect(job.body).toMatchObject({ status: "review", counts: { total: 2, pending: 0, unmatched: 2 } });
		const items = await get(`/imports/${created.body.id}/items`);
		expect(items.body.items.map((i: Json) => [i.row.name, i.row.status])).toEqual([
			["Heat", "completed"],
			["Ran", "want"],
		]);
		const library = await get("/library");
		expect(library.body.items).toEqual([]);
	});

	test("items page by row number and filter by state", async () => {
		const { upload, get } = api();
		const { body } = await upload(form(films(5)));
		const first = await get(`/imports/${body.id}/items?limit=2&state=pending`);
		expect(first.body.items.map((i: Json) => i.rowNo)).toEqual([1, 2]);
		const rest = await get(`/imports/${body.id}/items?limit=50&cursor=${first.body.nextCursor}`);
		expect(rest.body.items.map((i: Json) => i.rowNo)).toEqual([3, 4, 5]);
		expect(rest.body.nextCursor).toBeNull();
		expect((await get(`/imports/${body.id}/items?state=matched`)).body.items).toEqual([]);
		expect((await get(`/imports/${body.id}/items?state=nonsense`)).status).toBe(422);
	});

	test("S11.1 a 6 MB body is refused while it streams, with no Content-Length to trust", async () => {
		const { upload } = api();
		let sent = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent >= 6 * 1024 * 1024) return controller.close();
				sent += 65_536;
				controller.enqueue(new Uint8Array(65_536).fill(97));
			},
		});
		const got = await upload(body, "amy", { "content-type": "multipart/form-data; boundary=x" });
		expect(got.status).toBe(413);
		expect(got.body.error.code).toBe("PAYLOAD_TOO_LARGE");
		expect(await count("import_jobs")).toBe(0);
	});

	test("S11.1 a refused file leaves no job behind", async () => {
		const { upload } = api();
		const bomb = zip([{ name: "watched.csv", data: "x".repeat(26 * 1024 * 1024) }]);
		expect((await upload(form(bomb, "a.zip"))).status).toBe(413);
		expect((await upload(form(films(10_001)))).status).toBe(413);
		expect((await upload(form(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0]), "watched.csv"))).status).toBe(422);
		expect(await count("import_jobs")).toBe(0);
		expect(await count("import_items")).toBe(0);
	});

	test("anything but a source and one file is 422", async () => {
		const { upload } = api();
		const noFile = new FormData();
		noFile.set("source", "letterboxd");
		const otherSource = form(films(1));
		otherSource.set("source", "anilist");
		const twoFiles = form(films(1));
		twoFiles.append("file", new File([films(1)], "watched.csv"));
		for (const body of [noFile, otherSource, twoFiles, form(films(1), "watched.csv", { user: "bob" })]) {
			expect((await upload(body)).status).toBe(422);
		}
		await db.execute(sql`delete from rate_limits`);
		const json = await upload(JSON.stringify({ sample: true }), "amy", { "content-type": "application/json" });
		expect(json.status).toBe(422);
		const broken = await upload("nonsense", "amy", { "content-type": "multipart/form-data; boundary=x" });
		expect(broken.status).toBe(422);
	});

	test("visitors and demo accounts cannot upload, and another site cannot either", async () => {
		const { upload } = api();
		expect((await upload(form(films(1)), null)).status).toBe(401);
		const demo = await upload(form(films(1)), "d1");
		expect(demo.body.error.code).toBe("DEMO_RESTRICTED");
		expect((await upload(form(films(1)), "amy", { origin: "https://evil.test" })).status).toBe(403);
		expect(await count("import_jobs")).toBe(0);
	});

	test("L6 five imports a day, and a refused file is not one of them", async () => {
		const { upload } = api();
		for (let i = 0; i < 6; i += 1) expect((await upload(form("x", "no.csv"))).status).toBe(422);
		for (let i = 0; i < 5; i += 1) {
			expect((await upload(form(films(1)))).status).toBe(200);
			await db.execute(sql`delete from import_jobs`);
		}
		const sixth = await upload(form(films(1)));
		expect(sixth.status).toBe(429);
		expect(sixth.body.error.retryAfter).toBeGreaterThan(0);
	});

	test("L6 trying files has its own hourly limit", async () => {
		const { upload } = api();
		for (let i = 0; i < 30; i += 1) expect((await upload(form("x", "no.csv"))).status).toBe(422);
		expect((await upload(form("x", "no.csv"))).status).toBe(429);
	});

	test("S11.5 a second active job is 409, also when both arrive together", async () => {
		const { upload } = api();
		const both = await Promise.all([upload(form(films(2))), upload(form(films(2)))]);
		expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
		expect((await upload(form(films(2)))).status).toBe(409);
		expect(await count("import_items")).toBe(2);
		expect((await upload(form(films(2)), "bob")).status).toBe(200);
		await db.execute(sql`update import_jobs set status = 'cancelled' where user_id = 'amy'`);
		expect((await upload(form(films(2)))).status).toBe(200);
	});

	test("S11.5 nobody can see another person's job", async () => {
		const { upload, get } = api();
		const { body } = await upload(form(films(2)));
		for (const path of [`/imports/${body.id}`, `/imports/${body.id}/items`, "/imports/nope"]) {
			expect((await get(path, "bob")).status).toBe(404);
			expect((await get(path, null)).status).toBe(401);
		}
	});
});

describe("the worker", () => {
	test("S11.4 a restart resumes at the first pending row and repeats none", async () => {
		const seen: string[] = [];
		let dead = false;
		const first = api({
			// The process "dies" at the fourth row: it never answers again.
			match: (row: ImportRow) => {
				if (seen.length === 3) {
					dead = true;
					return new Promise(() => {});
				}
				seen.push(row.name);
				return unmatched(row);
			},
		});
		const { body } = await first.upload(form(films(8)));
		void first.imports.work();
		while (!dead) await Bun.sleep(5);

		const resumed: string[] = [];
		const second = api({
			match: (row) => {
				resumed.push(row.name);
				return unmatched(row);
			},
		});
		// Another worker leaves the job alone while the lease holds.
		await second.imports.work();
		expect(resumed).toEqual([]);
		second.clock.now += 31_000;
		await second.imports.work();
		expect(resumed).toEqual(["Film 3", "Film 4", "Film 5", "Film 6", "Film 7"]);
		expect((await second.get(`/imports/${body.id}`)).body).toMatchObject({
			status: "review",
			counts: { total: 8, unmatched: 8, pending: 0 },
		});
	});

	test("two workers never match the same row", async () => {
		const seen: string[] = [];
		const match: Matcher = async (row) => {
			seen.push(row.name);
			await Bun.sleep(1);
			return unmatched(row);
		};
		const first = api({ match });
		await first.upload(form(films(20)));
		await Promise.all([first.imports.work(), api({ match }).imports.work()]);
		expect(seen).toHaveLength(20);
		expect(new Set(seen).size).toBe(20);
	});

	test("a failing matcher backs off, keeps finished rows, then fails the job", async () => {
		let calls = 0;
		const flaky = api({
			match: async (row) => {
				calls += 1;
				if (row.name === "Film 1") throw new Error("upstream down");
				return unmatched(row);
			},
		});
		const { body } = await flaky.upload(form(films(3)));
		await flaky.imports.work();
		await flaky.imports.work();
		expect(calls).toBe(2);
		for (let i = 0; i < 4; i += 1) {
			flaky.clock.now += 61_000;
			await flaky.imports.work();
		}
		expect((await flaky.get(`/imports/${body.id}`)).body).toMatchObject({
			status: "failed",
			errorCode: "MATCH_FAILED",
			counts: { unmatched: 1, pending: 2 },
		});
		expect((await flaky.upload(form(films(1)))).status).toBe(200);
	});

	test("a result the database refuses counts as a failure too, not an endless retry", async () => {
		const app = api({
			match: async () => ({ state: "matched", titleId: "no-such-title", candidates: [] }),
		});
		const { body } = await app.upload(form(films(2)));
		for (let i = 0; i < 5; i += 1) {
			await app.imports.work();
			app.clock.now += 61_000;
		}
		expect((await app.get(`/imports/${body.id}`)).body).toMatchObject({ status: "failed", counts: { pending: 2 } });
	});

	test("a cancelled job stops being matched", async () => {
		let calls = 0;
		const app = api({
			match: async (row) => {
				calls += 1;
				await db.execute(sql`update import_jobs set status = 'cancelled'`);
				return unmatched(row);
			},
		});
		await app.upload(form(films(5)));
		await app.imports.work();
		expect(calls).toBe(1);
	});

	test("stopping releases the job at once", async () => {
		let calls = 0;
		const first = api({
			match: async (row) => {
				calls += 1;
				void first.imports.stop();
				return unmatched(row);
			},
		});
		await first.upload(form(films(5)));
		await first.imports.work();
		expect(calls).toBe(1);
		await api().imports.work();
		expect(await db.execute(sql`select status from import_jobs`).then((r) => r.rows[0]?.status)).toBe("review");
	});

	test("rows are deleted 7 days after a job finishes; the counts stay", async () => {
		const app = api({
			match: async () => {
				throw new Error("down");
			},
		});
		const { body } = await app.upload(form(films(3)));
		for (let i = 0; i < 5; i += 1) {
			await app.imports.work();
			app.clock.now += 61_000;
		}
		app.clock.now += 6 * day;
		await app.imports.retain();
		expect(await count("import_items")).toBe(3);
		app.clock.now += 2 * day;
		await app.imports.retain();
		expect(await count("import_items")).toBe(0);
		expect((await app.get(`/imports/${body.id}`)).body.counts).toMatchObject({ total: 3, pending: 3 });
	});
});

/** The real entry point over HTTP, with its own job loop. */
describe("a running server", () => {
	let own: Awaited<ReturnType<typeof createTestDatabase>>;
	let server: Awaited<ReturnType<typeof spawnServer>>;
	let store: Db;

	beforeAll(async () => {
		own = await createTestDatabase();
		server = await spawnServer(serverEnv(own.url));
		store = createDb(own.url);
	});
	afterAll(async () => {
		await server.stop();
		await store.$client.end();
		await own.drop();
	});

	const signUp = async (name: string) => {
		const response = await fetch(`${server.url}/api/auth/sign-up/email`, {
			method: "POST",
			headers: { origin, "content-type": "application/json" },
			body: JSON.stringify({ name, email: `${name}@x.test`, password: "a long test password" }),
		});
		expect(response.status).toBe(200);
		return cookieOf(response);
	};
	const post = (cookie: string, content: string) =>
		fetch(`${server.url}/api/imports`, { method: "POST", headers: { origin, cookie }, body: form(content) });
	const states = async (id: string) => {
		const found = await store.execute(
			sql`select match_state as state, count(*)::int as n from import_items where job_id = ${id} group by 1`,
		);
		return Object.fromEntries(found.rows.map((r) => [String(r.state), Number(r.n)]));
	};
	const until = async (check: () => Promise<boolean>) => {
		const end = Date.now() + 60_000;
		while (!(await check())) {
			if (Date.now() > end) throw new Error("timed out");
			await Bun.sleep(10);
		}
	};

	test("S11.1 a 6 MB upload over HTTP is refused in our own words", async () => {
		const cookie = await signUp("oversize");
		const response = await post(cookie, "x".repeat(6 * 1024 * 1024));
		expect(response.status).toBe(413);
		expect(((await response.json()) as Json).error.code).toBe("PAYLOAD_TOO_LARGE");
	});

	test("S11.6 answers within 200 ms while a 10,000-row import runs", async () => {
		const cookie = await signUp("latency");
		const times: number[] = [];
		let running = true;
		const probe = (async () => {
			while (running) {
				const started = performance.now();
				const response = await fetch(`${server.url}/api/me`, { headers: { cookie } });
				expect(response.status).toBe(200);
				await response.arrayBuffer();
				times.push(performance.now() - started);
				await Bun.sleep(10);
			}
		})();

		const response = await post(cookie, films(10_000));
		expect(response.status).toBe(200);
		const { id } = (await response.json()) as Json;
		const during = times.length;
		await until(async () => (await states(id)).unmatched === 10_000);
		running = false;
		await probe;

		expect(times.length - during).toBeGreaterThan(20);
		console.log(`S11.6: ${times.length} requests, slowest ${Math.max(...times).toFixed(0)} ms`);
		expect(Math.max(...times)).toBeLessThan(200);
	}, 90_000);

	test("S11.4 killed during matching, it finishes after a restart without redoing rows", async () => {
		const cookie = await signUp("killed");
		const response = await post(cookie, films(10_000));
		const { id } = (await response.json()) as Json;
		await until(async () => ((await states(id)).unmatched ?? 0) > 100);
		await server.kill();

		const left = await states(id);
		expect(left.pending).toBeGreaterThan(0);
		// A state the matcher here never writes: it survives only if the row is left alone.
		await store.execute(
			sql`update import_items set match_state = 'skipped' where job_id = ${id} and match_state = 'unmatched'`,
		);
		// The dead process's lease, run out, so the test need not wait 30 seconds.
		await store.execute(sql`update import_jobs set locked_until = now() where id = ${id}`);

		server = await spawnServer(serverEnv(own.url));
		await until(async () => !(await states(id)).pending);
		expect(await states(id)).toEqual({ skipped: left.unmatched as number, unmatched: left.pending as number });
	}, 90_000);
});

/** Films of the sample catalogue, by number. */
const sample = (n: number) => 900_000_100 + n;

/** An upload whose rows are matched to sample films by their name, "Film 1". */
async function inReview(csv: string, filename = "watched.csv") {
	let titles: ReturnType<typeof api>["titles"] | undefined;
	const match: Matcher = async (row) => {
		const n = Number(/^Film (\d+)$/.exec(row.name)?.[1]);
		if (!n || !titles) return { state: "unmatched", titleId: null, candidates: [] };
		const film = await titles.title("movie", sample(n));
		const candidate = { titleId: film.id, name: film.name, year: 2026, posterUrl: null };
		return { state: "matched", titleId: film.id, candidates: [candidate] };
	};
	const a = api({ match });
	titles = a.titles;
	const { body } = await a.upload(form(csv, filename));
	await a.imports.work();
	const id = body.id as string;
	return { ...a, id, filmId: async (n: number) => (await a.titles.title("movie", sample(n))).id };
}

const rated =
	"Date,Name,Year,Letterboxd URI,Rating\n2026-01-02,Film 1,2026,a,4\n2026-01-02,Film 2,2026,b,3\n2026-01-02,Unknown,1990,c,2\n";
const library = async () =>
	(
		await db.execute(
			sql`select title_id, status, rating, completed_on from user_titles where user_id = 'amy' order by title_id`,
		)
	).rows;

describe("S12 review and apply", () => {
	test("S12.2 nothing reaches the library before Apply", async () => {
		const { id, write, get } = await inReview(rated, "ratings.csv");
		await write("PATCH", `/imports/${id}/items/3`, { tmdbId: sample(3) });
		expect((await get(`/imports/${id}`)).body.counts).toMatchObject({ matched: 3, unmatched: 0 });
		expect(await library()).toEqual([]);
		expect((await db.execute(sql`select 1 from activity_events`)).rows).toEqual([]);
	});

	test("S12.1 an unmatched film is found by hand; a row can be skipped", async () => {
		const { id, write, get } = await inReview(rated, "ratings.csv");
		const picked = await write("PATCH", `/imports/${id}/items/3`, { tmdbId: sample(3) });
		expect(picked.body).toMatchObject({ rowNo: 3, matchState: "matched" });
		expect(picked.body.candidates).toHaveLength(1);
		const skipped = await write("PATCH", `/imports/${id}/items/1`, { skip: true });
		expect(skipped.body).toMatchObject({ matchState: "skipped", titleId: null });
		const back = await write("PATCH", `/imports/${id}/items/1`, { titleId: skipped.body.candidates[0].titleId });
		expect(back.body.matchState).toBe("matched");
		// Only what was offered for the row may be chosen by id.
		expect((await write("PATCH", `/imports/${id}/items/2`, { titleId: picked.body.titleId })).status).toBe(422);
		expect((await write("PATCH", `/imports/${id}/items/9`, { skip: true })).status).toBe(404);
		expect((await write("PATCH", `/imports/${id}/items/1`, { skip: true }, "bob")).status).toBe(404);
		expect((await get("/imports", "bob")).body).toEqual({ job: null });
	});

	test("S12.3 keep leaves entries alone, replace updates them, twice changes nothing more", async () => {
		for (const onConflict of ["keep", "replace"] as const) {
			await db.execute(sql`delete from import_jobs`);
			await db.execute(sql`delete from user_titles`);
			await db.execute(sql`delete from rate_limits`);
			const { id, write, filmId } = await inReview(rated, "ratings.csv");
			const first = await filmId(1);
			await db.execute(
				sql`insert into user_titles (user_id, title_id, status, rating, notes) values ('amy', ${first}, 'watching', 2, 'mine')`,
			);
			const done = await write("POST", `/imports/${id}/apply`, { onConflict });
			expect(done.body).toMatchObject({ status: "done" });
			const rows = await library();
			expect(rows.find((r) => r.title_id === first)).toMatchObject(
				onConflict === "keep" ? { status: "watching", rating: 2 } : { status: "completed", rating: 8 },
			);
			const again = await write("POST", `/imports/${id}/apply`, { onConflict: "replace" });
			expect(again.body.counts).toEqual(done.body.counts);
			expect(await library()).toEqual(rows);
		}
	});

	test("S12.4 the summary's numbers equal the rows in the database", async () => {
		const csv = `${header}\n${[1, 2, 3, 4].map((n) => `2026-01-02,Film ${n},2026,u${n}`).join("\n")}\n2026-01-02,Unknown,1990,z\n`;
		const { id, write, filmId, imports, clock, get } = await inReview(csv);
		await db.execute(
			sql`insert into user_titles (user_id, title_id, status) values ('amy', ${await filmId(1)}, 'want')`,
		);
		await write("PATCH", `/imports/${id}/items/2`, { skip: true });
		// Two rows chosen as the same film make one entry.
		await write("PATCH", `/imports/${id}/items/5`, { tmdbId: sample(3) });
		const done = await write("POST", `/imports/${id}/apply`, { onConflict: "keep" });
		expect(done.body.counts).toMatchObject({ total: 5, added: 2, updated: 0, unchanged: 2, skipped: 1 });
		expect(await library()).toHaveLength(3);
		const applied = await db.execute(sql`select count(*)::int as n from import_items where applied_at is not null`);
		expect(applied.rows[0]?.n).toBe(4);
		clock.now += 8 * day;
		await imports.retain();
		expect((await get(`/imports/${id}`)).body.counts).toEqual(done.body.counts);
	});

	test("S12.4 more rows than one batch, and an interrupted apply carries on", async () => {
		const { id, write, filmId } = await inReview(films(250));
		const film = await filmId(1);
		await db.execute(sql`update import_items set match_state = 'matched', title_id = ${film}`);
		await db.execute(sql`update import_jobs set status = 'applying'`);
		const done = await write("POST", `/imports/${id}/apply`, { onConflict: "replace" });
		expect(done.body.counts).toMatchObject({ added: 1, updated: 0, unchanged: 249 });
	});

	test("S12.5 the same job is found again after leaving", async () => {
		const { id, get } = await inReview(rated, "ratings.csv");
		expect((await get("/imports")).body.job).toMatchObject({ id, status: "review" });
	});

	test("cancel is idempotent, frees the slot and blocks apply", async () => {
		const { id, write, upload } = await inReview(rated, "ratings.csv");
		expect((await write("POST", `/imports/${id}/cancel`, {}, "bob")).status).toBe(404);
		const cancelled = await write("POST", `/imports/${id}/cancel`, {});
		expect(cancelled.body).toMatchObject({ status: "cancelled" });
		expect(cancelled.body.finishedAt).not.toBeNull();
		expect((await write("POST", `/imports/${id}/cancel`, {})).body).toEqual(cancelled.body);
		expect((await write("POST", `/imports/${id}/apply`, { onConflict: "keep" })).status).toBe(409);
		expect((await write("PATCH", `/imports/${id}/items/1`, { skip: true })).status).toBe(409);
		expect((await upload(form(films(1)))).status).toBe(200);
		expect(await library()).toEqual([]);
	});

	test("review text becomes a private note, never a public review", async () => {
		const csv =
			"Date,Name,Year,Letterboxd URI,Rating,Review,Watched Date\n2026-01-02,Film 1,2026,a,5,So good,2025-03-04\n";
		const { id, write } = await inReview(csv, "reviews.csv");
		await write("POST", `/imports/${id}/apply`, { onConflict: "keep" });
		const row = (await db.execute(sql`select notes, completed_on::text as day from user_titles`)).rows[0];
		expect(row).toEqual({ notes: "So good", day: "2025-03-04" });
		expect((await db.execute(sql`select 1 from reviews`)).rows).toEqual([]);
	});

	test("a job left in review expires after 30 days", async () => {
		const { id, imports, clock, get } = await inReview(rated, "ratings.csv");
		clock.now += 31 * day;
		await imports.retain();
		expect((await get(`/imports/${id}`)).body.status).toBe("cancelled");
	});

	test("S12.5 an upstream 429 slows matching and never fails the job", async () => {
		let limited = 8;
		const a = api({
			match: async () => {
				if (limited-- > 0) throw unavailable(3);
				return { state: "unmatched", titleId: null, candidates: [] };
			},
		});
		const { body } = await a.upload(form(films(2)));
		for (let i = 0; i < 8; i++) {
			await a.imports.work();
			expect((await a.get(`/imports/${body.id}`)).body.status).toBe("matching");
			a.clock.now += 3000;
		}
		await a.imports.work();
		expect((await a.get(`/imports/${body.id}`)).body.status).toBe("review");
	});

	test("the sample file matches the sample catalogue through the real matcher", async () => {
		const log = () => {};
		const catalog = createCatalog({ mode: "fixtures", log });
		const titles = createTitles({ db, source: catalog.details, log });
		const a = api({ match: catalogMatcher({ catalog, titles }) });
		const { body } = await a.upload(form(sampleLetterboxd, "watched.csv"));
		await a.imports.work();
		expect((await a.get(`/imports/${body.id}`)).body.counts).toMatchObject({ total: 4, matched: 3, unmatched: 1 });
	});
});
