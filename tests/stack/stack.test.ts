/**
 * S21: the production-like stack in Docker (images, proxy, database). Needs a
 * Docker daemon, so it is not part of `verify`: run `bun run test:stack`.
 * S21.2 is `bun run test:e2e:stack`; S21.3 is scripts/rollback-rehearsal.sh.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { $ } from "bun";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "../..");
const project = "nocturne-s21";
const port = 3221;
const origin = `http://localhost:${port}`;
const env = {
	...process.env,
	APP_PORT: String(port),
	POSTGRES_PORT: "55441",
	SERVER_TAG: "s21",
	WEB_TAG: "s21",
	GIT_SHA: "s21-test",
	BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
	INTERNAL_PROXY_SECRET: randomBytes(32).toString("hex"),
	POSTGRES_PASSWORD: randomBytes(16).toString("hex"),
};
const compose = (...args: string[]) =>
	$`docker compose -p ${project} -f docker-compose.yml ${args}`.cwd(root).env(env).quiet();
const idOf = async (service: string) => (await compose("ps", "-aq", service).text()).trim();
const inspect = async (target: string, format: string) =>
	(await $`docker inspect --format ${format} ${target}`.quiet().text()).trim();
const psql = async (database: string, query: string) =>
	(await compose("exec", "-T", "postgres", "psql", "-U", "postgres", "-d", database, "-Atc", query).text()).trim();

async function until(check: () => Promise<boolean>, what: string, ms = 60_000) {
	const end = Date.now() + ms;
	while (!(await check().catch(() => false))) {
		if (Date.now() > end) throw new Error(`timed out: ${what}`);
		await Bun.sleep(500);
	}
}
const ready = async () => (await fetch(`${origin}/api/ready`)).status;

const account = { email: "s21@example.test", password: "correct-horse-battery" };
const post = (base: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
	fetch(`${base}${path}`, {
		method: "POST",
		headers: { origin, "content-type": "application/json", ...headers },
		body: JSON.stringify(body),
	});
const cookieOf = (response: Response) =>
	response.headers
		.getSetCookie()
		.map((line) => line.split(";")[0])
		.join("; ");

beforeAll(async () => {
	await compose("down", "-v", "--remove-orphans");
	await compose("up", "-d", "--build", "--wait");
}, 900_000);
afterAll(async () => {
	await compose("down", "-v", "--remove-orphans");
}, 120_000);

describe("S21.1 images", () => {
	for (const [service, user] of [
		["server", "bun"],
		["web", "node"],
	] as const) {
		const image = `nocturne-${service}:s21`;

		test(`${service} runs as non-root and is healthy`, async () => {
			expect(await inspect(image, "{{.Config.User}}")).toBe(user);
			expect(await inspect(await idOf(service), "{{.State.Health.Status}}")).toBe("healthy");
		});

		test(`${service} holds no env file, docs, tests or source`, async () => {
			const found = await $`docker run --rm --entrypoint sh ${image} -c ${
				"find /app \\( -name '.env*' -o -name docs -o -name e2e -o -name tests -o -name test-results -o -name '*.test.*' -o -name '*.log' -o -name '*.ts' -o -name '.git' \\) -not -path '*/node_modules/*'"
			}`
				.quiet()
				.text();
			expect(found.trim()).toBe("");
		});
	}

	test("server ships the anime map's licence notice and data, and the TMDB purge", async () => {
		const run = (script: string) => $`docker run --rm --entrypoint sh nocturne-server:s21 -c ${script}`.quiet().text();
		const notice = await run("cat /app/licenses/anime-map/LICENSE.md");
		expect(notice).toContain("Open Database License");
		expect(notice).toContain("https://opendatacommons.org/licenses/odbl/1-0/");
		expect(notice).toContain("Fribb/anime-lists");
		expect(await run("head -c 200 /app/licenses/anime-map/anime-map.json")).toContain("ODbL-1.0");
		expect(await run("bun /app/purge-tmdb.mjs 2>&1 || true")).toContain("pass --yes");
	});

	test("the proxy routes by path and replaces a forged client address", async () => {
		expect((await fetch(`${origin}/health`)).status).toBe(200);
		expect(await (await fetch(`${origin}/api/health`)).json()).toEqual({ ok: true, version: "s21-test" });
		const forged = { "x-real-ip": "203.0.113.77", "cf-connecting-ip": "203.0.113.78" };
		await fetch(`${origin}/api/catalog/search?q=red`, { headers: forged });
		const keys = await psql("nocturne", "select key from rate_limits where key like 'catalog-ip:%'");
		expect(keys).not.toBe("");
		expect(keys).not.toContain("203.0.113.7");
	});
});

test("S21.5 a stopped database makes /api/ready 503, and it recovers without a restart", async () => {
	const server = await idOf("server");
	const started = await inspect(server, "{{.State.StartedAt}}");
	expect(await ready()).toBe(200);
	await compose("stop", "postgres");
	try {
		await until(async () => (await ready()) === 503, "503");
	} finally {
		await compose("start", "postgres");
	}
	await until(async () => (await ready()) === 200, "recovery");
	expect(await inspect(server, "{{.State.StartedAt}}")).toBe(started);
}, 180_000);

test("S21.5 shutting the server down closes party sockets with 4011", async () => {
	const signedUp = await post(origin, "/api/auth/sign-up/email", { ...account, name: "S" });
	expect(signedUp.status).toBe(200);
	const cookie = cookieOf(signedUp);
	const made = await post(origin, "/api/parties", { name: "Ferry", visibility: "public", maxSize: 4 }, { cookie });
	expect(made.status).toBe(200);
	const { id } = (await made.json()) as { id: string };
	const socket = new WebSocket(`ws://localhost:${port}/api/parties/${id}/ws`, {
		headers: { cookie, origin },
	} as unknown as string[]);
	const closed = new Promise<number>((resolve) => socket.addEventListener("close", (event) => resolve(event.code)));
	await new Promise((resolve, reject) => {
		socket.addEventListener("message", resolve, { once: true });
		socket.addEventListener("error", reject, { once: true });
	});
	const server = await idOf("server");
	await compose("stop", "server");
	expect(await closed).toBe(4011);
	// It left by itself, not because Docker gave up waiting and killed it.
	expect(await inspect(server, "{{.State.ExitCode}}")).toBe("0");
	await compose("start", "server");
	await until(async () => (await ready()) === 200, "restart");
}, 180_000);

test("S21.4 a backup restored into an empty database keeps every row, and sign-in works", async () => {
	const folder = mkdtempSync(join(tmpdir(), "nocturne-backup-"));
	const file = join(folder, "nocturne.dump");
	const restored = "nocturne-s21-restored";
	try {
		// Nothing may write between the dump and the count.
		await compose("stop", "web", "server");
		const postgres = await idOf("postgres");
		await $`sh scripts/backup.sh ${postgres} nocturne ${file}`.cwd(root).quiet();
		await $`sh scripts/restore.sh ${postgres} restored ${file}`.cwd(root).quiet();
		const counts = async (database: string) => (await $`sh scripts/row-counts.sh ${postgres} ${database}`.cwd(root).quiet().text()).trim();
		const source = await counts("nocturne");
		expect(source).toMatch(/public\.user\|[1-9]/);
		expect(await counts("restored")).toBe(source);
		// A second restore into the same, no longer empty, database is refused.
		const again = await $`sh scripts/restore.sh ${postgres} restored ${file}`.cwd(root).nothrow().quiet();
		expect(again.exitCode).not.toBe(0);

		await compose(
			"run", "-d", "--no-deps", "--name", restored, "-p", "127.0.0.1:3222:3000",
			"-e", `DATABASE_URL=postgresql://postgres:${env.POSTGRES_PASSWORD}@postgres:5432/restored`,
			"-e", "NODE_ENV=development",
			"server",
		);
		const base = "http://127.0.0.1:3222";
		await until(async () => (await fetch(`${base}/api/ready`)).ok, "restored server");
		const signedIn = await post(base, "/api/auth/sign-in/email", account);
		expect(signedIn.status).toBe(200);
		const me = await fetch(`${base}/api/me`, { headers: { cookie: cookieOf(signedIn) } });
		expect(((await me.json()) as { user: { email: string } }).user.email).toBe(account.email);

		// The licence-end purge runs from the shipped image, on the copy.
		const purge = await $`docker exec ${restored} bun /app/purge-tmdb.mjs --yes`.quiet().text();
		expect(purge).toContain("Cleared");
	} finally {
		await $`docker rm -f ${restored}`.nothrow().quiet();
		rmSync(folder, { recursive: true, force: true });
		await compose("up", "-d", "--wait", "server", "web");
	}
}, 300_000);
