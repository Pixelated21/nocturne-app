import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { gzipSync } from "node:zlib";

import { ports } from "./ports";

// S20: every route of PLAN §3, for each role, in full, empty, loading, error and offline states,
// against the production build. `SWEEP_SHOTS=1` saves a picture of each to test-results/sweep.
const built = `http://localhost:${ports.builtWeb}`;

const open = [
	"/",
	"/login",
	"/signup",
	"/movies",
	"/series",
	"/anime",
	"/search?q=the",
	"/title/tv/900000201",
	"/title/movie/900000101",
	"/title/tv/900000219/season/1",
	"/credits",
	"/privacy",
	"/no-such-page",
];
const signedIn = [
	"/onboarding",
	"/discover",
	"/library",
	"/lists",
	"/friends",
	"/friends/requests",
	"/activity",
	"/activity?scope=me",
	"/notifications",
	"/settings",
	"/settings/import",
	"/parties",
	"/parties/new",
	"/parties/join",
];

let visitor = 0;
type Fault = "none" | "slow" | "500" | "401" | "offline" | "many" | "one";

const long = "The Extraordinarily Long Voyage of the Lighthouse Keeper's Second Cousin, Part Eleven: Unabridged";

/** Long names, no artwork, and either one of each row or thirty. */
function reshape(value: unknown, count: number, key = ""): unknown {
	if (Array.isArray(value)) {
		const rows = value.map((item) => reshape(item, count));
		if (key !== "items" || !rows.length) return rows;
		return Array.from({ length: count }, (_, i) => {
			const row = rows[i % rows.length] as Record<string, unknown>;
			if (i < rows.length || typeof row !== "object") return row;
			const copy = { ...row };
			if (typeof copy.id === "string") copy.id = `${copy.id}-${i}`;
			if (typeof copy.id === "number") copy.id = copy.id + i * 1000;
			if (typeof copy.titleId === "string") copy.titleId = `${copy.titleId}-${i}`;
			if (typeof copy.rowNo === "number") copy.rowNo = i + 1;
			return copy;
		});
	}
	if (value && typeof value === "object") {
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, reshape(v, count, k)]));
	}
	if (typeof value !== "string") return value;
	if (["name", "originalName"].includes(key)) return long;
	if (["poster", "posterUrl", "posterPath", "backdrop", "backdropPath"].includes(key)) return null;
	return value;
}

/** Forwards the API to the test server, with a fault that can be switched on. */
async function proxy(page: Page) {
	const address = `203.0.114.${(test.info().project.name === "phone" ? 100 : 10) + visitor++}`;
	const state: { fault: Fault; held: (() => void)[]; errors: string[] } = { fault: "none", held: [], errors: [] };
	page.on("pageerror", (error) => state.errors.push(error.message));
	await page.route(`${built}/api/**`, async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		// Who is signed in keeps answering, so a fault shows on the page's own data.
		const identity = url.pathname === "/api/me" || url.pathname.startsWith("/api/auth/");
		const fault = state.fault;
		const failure = (status: number, code: string) =>
			route.fulfill({ status, json: { error: { code, message: "Something went wrong.", requestId: "sweep" } } });
		try {
			if (fault === "401" && !url.pathname.startsWith("/api/auth/")) return await failure(401, "UNAUTHENTICATED");
			if (fault === "offline" && !identity) return await route.abort("internetdisconnected");
			if (fault === "500" && !identity) return await failure(500, "INTERNAL");
			if (fault === "slow" && !identity) await new Promise<void>((release) => state.held.push(release));
			const response = await route.fetch({
				url: `http://127.0.0.1:${ports.api}${url.pathname}${url.search}`,
				headers: {
					...(await request.allHeaders()),
					origin: `http://localhost:${ports.devWeb}`,
					"x-real-ip": address,
				},
			});
			const json = response.headers()["content-type"]?.includes("json");
			if ((fault === "many" || fault === "one") && request.method() === "GET" && !identity && json) {
				return await route.fulfill({ response, json: reshape(await response.json(), fault === "one" ? 1 : 30) });
			}
			await route.fulfill({ response });
		} catch (error) {
			// Leaving a page, or ending a test, abandons its requests.
			if (!/Test ended|closed|disposed|Route is already handled/.test(String(error))) throw error;
		}
	});
	return state;
}

const still = (page: Page) =>
	page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				// The skeleton pulse never ends.
				.filter((a) => a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
				.map((a) => a.finished.catch(() => null)),
		),
	);

async function load(page: Page, path: string) {
	await page.goto(`${built}${path}`);
	await page.waitForLoadState("networkidle");
	await still(page);
}

/** A client navigation, so the browser (and the fault) makes the requests rather than SSR. */
async function go(page: Page, path: string) {
	await page.evaluate((to) => {
		history.pushState({}, "", to);
		dispatchEvent(new PopStateEvent("popstate", { state: {} }));
	}, path);
}

async function shot(page: Page, state: string, path: string) {
	if (!process.env.SWEEP_SHOTS) return;
	const name = path.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home";
	await page.screenshot({
		path: `test-results/sweep/${test.info().project.name}/${state}/${name}.png`,
		fullPage: true,
		animations: "disabled",
	});
}

async function accessible(page: Page, where: string) {
	await still(page);
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect.soft(violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`), `${where}: axe`).toEqual([]);
}

async function fits(page: Page, where: string) {
	const found = await page.evaluate(() => {
		const width = document.documentElement.clientWidth;
		// Content cut off by an ancestor that neither scrolls nor marks the cut with an ellipsis.
		const lost = [...document.querySelectorAll<HTMLElement>("main h1, main h2, main h3, main p, main a, main button")]
			.filter((el) => el.checkVisibility({ visibilityProperty: true }) && !el.closest(".sr-only"))
			.filter((el) => {
				const box = el.getBoundingClientRect();
				if (box.width <= 1) return false;
				for (let up = el.parentElement; up; up = up.parentElement) {
					if (["auto", "scroll"].includes(getComputedStyle(up).overflowX)) return false;
				}
				return box.right > width + 1 || box.left < -1;
			})
			.map((el) => (el.textContent ?? "").slice(0, 40));
		return { over: document.documentElement.scrollWidth - width, lost };
	});
	expect.soft(found, `${where}: fits the width`).toEqual({ over: 0, lost: [] });
}

/** 320 px, and 200% zoom (half the CSS pixels of the window). */
async function narrow(page: Page, where: string) {
	const size = page.viewportSize() as { width: number; height: number };
	for (const next of [{ width: 320, height: 640 }, { width: 720, height: 450 }]) {
		await page.setViewportSize(next);
		await still(page);
		await fits(page, `${where} at ${next.width}`);
	}
	await page.setViewportSize(size);
}

async function full(page: Page, path: string, state: string) {
	await load(page, path);
	await expect.soft(page.getByRole("heading", { level: 1 }), `${path}: one h1`).toHaveCount(1);
	await accessible(page, `${state} ${path}`);
	await fits(page, `${state} ${path}`);
	await shot(page, state, path);
}

async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
	return page.evaluate(
		async ([method, path, body]) => {
			const response = await fetch(path as string, {
				method: method as string,
				headers: body ? { "content-type": "application/json" } : {},
				body: body ? JSON.stringify(body) : undefined,
			});
			if (!response.ok) throw new Error(`${method} ${path} ${response.status}`);
			return response.json();
		},
		[method, path, body],
	) as Promise<T>;
}

async function demo(page: Page) {
	await load(page, "/");
	await page.getByRole("button", { name: "Try the demo" }).click();
	await expect(page).toHaveURL(`${built}/discover`);
}

/** The routes that need an id: a list, its share link, a person, a party and an import job. */
async function owned(page: Page) {
	const lists = await api<{ items: { id: string }[] }>(page, "GET", "/api/lists");
	const list = lists.items[0]?.id as string;
	const { shareToken } = await api<{ shareToken: string }>(page, "POST", `/api/lists/${list}/share`);
	const friends = await api<{ items: { handle: string }[] }>(page, "GET", "/api/friends");
	const party = await api<{ id: string }>(page, "POST", "/api/parties", { name: "Sweep night", visibility: "public", maxSize: 4 });
	await load(page, "/settings/import");
	await page.getByRole("button", { name: "Import the sample file" }).click();
	await expect(page.getByRole("button", { name: /^Apply/ })).toBeEnabled({ timeout: 15_000 });
	const job = new URL(page.url()).pathname;
	return [`/lists/${list}`, `/l/${shareToken}`, `/u/${friends.items[0]?.handle}`, `/party/${party.id}`, job];
}

test("S20.1 and S20.3 every route, full, for a visitor and for the demo", async ({ page }) => {
	test.setTimeout(600_000);
	const state = await proxy(page);
	for (const path of open) {
		await full(page, path, "visitor");
		await narrow(page, path);
	}
	await demo(page);
	const routes = [...signedIn, ...(await owned(page))];
	for (const path of [...routes, ...open.filter((p) => !["/login", "/signup"].includes(p))]) {
		await full(page, path, "demo");
		await narrow(page, path);
	}
	// Long titles, no artwork, then one of each row and thirty of each.
	for (const fault of ["one", "many"] as const) {
		for (const path of ["/discover", "/movies", "/search?q=the", "/title/tv/900000201", ...routes]) {
			await load(page, "/privacy");
			state.fault = fault;
			await go(page, path);
			await page.waitForLoadState("networkidle");
			await expect.soft(page.getByRole("heading", { level: 1 }).first(), `${fault} ${path}`).toBeVisible();
			await page.waitForTimeout(150);
			await fits(page, `${fault} ${path}`);
			if (fault === "many") await narrow(page, `${fault} ${path}`);
			await shot(page, fault, path);
			state.fault = "none";
		}
	}
	expect(state.errors).toEqual([]);
});

test("S20.1 every signed-in route, empty", async ({ page }) => {
	test.setTimeout(300_000);
	const state = await proxy(page);
	await load(page, "/signup");
	await page.getByLabel("Name").fill("Sam");
	await page.getByLabel("Email").fill(`s20-${Date.now()}-${test.info().project.name}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByLabel("Password").press("Enter");
	await expect(page).toHaveURL(`${built}/onboarding`);
	for (const path of signedIn) {
		await full(page, path, "empty");
		await narrow(page, path);
	}
	expect(state.errors).toEqual([]);
});

const withData = [
	"/discover",
	"/movies",
	"/series",
	"/anime",
	"/search?q=the",
	"/title/tv/900000201",
	"/title/movie/900000101",
	"/title/tv/900000219/season/1",
	"/library",
	"/lists",
	"/friends",
	"/friends/requests",
	"/activity",
	"/activity?scope=me",
	"/notifications",
	"/settings",
	"/settings/import",
	"/parties",
];

for (const fault of ["slow", "500", "offline"] as const) {
	test(`S20.4 every route that reads data, ${fault}`, async ({ page }) => {
		test.setTimeout(400_000);
		const state = await proxy(page);
		await demo(page);
		const routes = [...withData, ...(await owned(page))];
		for (const path of routes) {
			// A full load drops the cache, so the next page has to ask.
			await load(page, "/privacy");
			state.fault = fault;
			await go(page, path);
			const main = page.getByRole("main");
			if (fault === "slow") {
				await expect.soft(main.locator("[aria-busy=true]").first(), `${path}: loading`).toBeVisible();
				await accessible(page, `loading ${path}`);
				await fits(page, `loading ${path}`);
			} else {
				await expect
					.soft(main.getByRole("button", { name: /^Try again/ }).first(), `${fault} ${path}: a way forward`)
					.toBeVisible({ timeout: 10_000 });
				await expect.soft(main.locator("[aria-busy=true]"), `${fault} ${path}: no endless skeleton`).toHaveCount(0);
				await accessible(page, `${fault} ${path}`);
			}
			await shot(page, fault, path);
			state.fault = "none";
			for (const release of state.held.splice(0)) release();
		}
		expect(state.errors).toEqual([]);
	});
}

test("S20.4 a session that ends in the middle of use leads to sign in", async ({ page }) => {
	const state = await proxy(page);
	await demo(page);
	await load(page, "/privacy");
	await demo(page);
	// The URL changes before the account has loaded; the session must end after the page has seen it.
	await expect(page.getByRole("complementary", { name: "Demo account" })).toBeVisible();
	state.fault = "401";
	await page.getByRole("link", { name: "Library" }).first().click();
	await expect(page).toHaveURL(/\/login\?ended=true/);
	await expect(page.getByText("Your session ended. Sign in again to carry on.")).toBeVisible();
	await accessible(page, "session ended");
});

test("S20.5 main routes load under 200 KB of compressed script", async ({ browser }) => {
	test.skip(test.info().project.name !== "desktop", "the same files on both");
	test.setTimeout(120_000);
	const sizes: Record<string, number> = {};
	const context = await browser.newContext();
	const page = await context.newPage();
	await proxy(page);
	await demo(page);
	for (const path of ["/", "/discover", "/movies", "/search?q=the", "/title/tv/900000201", "/library", "/parties"]) {
		const scripts: Promise<number>[] = [];
		const count = (response: import("@playwright/test").Response) => {
			if (response.request().resourceType() === "script" || response.url().endsWith(".js"))
				scripts.push(response.body().then((body) => gzipSync(body).length));
		};
		const fresh = await context.newPage();
		await proxy(fresh);
		fresh.on("response", count);
		await load(fresh, path);
		sizes[path] = Math.round((await Promise.all(scripts)).reduce((a, b) => a + b, 0) / 1024);
		await fresh.close();
	}
	console.log("compressed script KB", JSON.stringify(sizes));
	for (const [path, size] of Object.entries(sizes)) expect.soft(size, `${path} KB`).toBeLessThan(200);
	await context.close();
});
