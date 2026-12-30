import { expect, type Page, test } from "@playwright/test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { fakeKeys } from "../tests/support/fake-tmdb";
import { ports } from "./ports";

// S04, the built web app against a live-mode API whose TMDB is a local fake.
const built = `http://localhost:${ports.builtWeb}`;

let visitor = 0;

/** Forwards `/api` to the live-mode server (or the sample one) and collects page errors. */
async function open(page: Page, path: string, api = ports.catalogApi) {
	const address = `198.51.100.${(test.info().project.name === "phone" ? 120 : 20) + visitor++}`;
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.route(`${built}/api/**`, async (route) => {
		const url = new URL(route.request().url());
		try {
			const response = await route.fetch({
				url: `http://127.0.0.1:${api}${url.pathname}${url.search}`,
				headers: { ...(await route.request().allHeaders()), "x-real-ip": address },
			});
			await route.fulfill({ response });
		} catch {
			// The app cancels a search it no longer wants.
		}
	});
	await page.goto(`${built}${path}`);
	await page.waitForLoadState("networkidle");
	return errors;
}

const card = (page: Page, name: string) => page.getByRole("main").getByText(name, { exact: true }).last();

/** Screens for the visual review: run with `EVIDENCE=1` to save them. */
async function evidence(page: Page, name: string) {
	if (!process.env.EVIDENCE) return;
	await page.screenshot({
		path: `docs/design-system/evidence/rendered/catalog-${name}-${test.info().project.name}.png`,
	});
}

test("S04.2 zero results says nothing found; a 500, a timeout and a 429 offer retry", async ({ page }) => {
	const errors = await open(page, "/search?q=nothing");
	await expect(page.getByRole("heading", { name: "Nothing found" })).toBeVisible();
	await expect(page.getByRole("button", { name: /Try again/ })).toHaveCount(0);
	await evidence(page, "search-none");

	const box = page.getByLabel("Title");
	for (const q of ["boom", "hang", "ratelimit"]) {
		await box.fill(q);
		await expect(page.getByRole("heading", { name: "The catalogue did not respond" })).toBeVisible();
		await expect(page.getByRole("button", { name: /Try again/ })).toBeVisible();
		await expect(page.getByRole("heading", { name: "Nothing found" })).toHaveCount(0);
		await expect(card(page, "Western Cartoon Film")).toHaveCount(0);
		if (q === "boom") await evidence(page, "search-error");
		// The 429 pauses the server's upstream calls for a second.
		if (q === "ratelimit") {
			await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeEnabled();
		}
	}
	expect(errors).toEqual([]);
});

test("S04.7 filters and page live in the URL and back and forward restore them", async ({ page }) => {
	const errors = await open(page, "/movies");
	await expect(card(page, "The Mirror Film")).toBeVisible();
	await evidence(page, "movies");

	await page.getByRole("link", { name: "Top rated" }).click();
	await expect(page).toHaveURL(`${built}/movies?sort=rating`);
	await page.getByLabel("Genre").selectOption("18");
	await expect(page).toHaveURL(`${built}/movies?sort=rating&genre=18`);
	// S27 L11: the next page is added under the first.
	await page.getByRole("button", { name: "Load more" }).click();
	await expect(card(page, "Film page 2")).toBeVisible();
	await expect(card(page, "The Mirror Film")).toBeVisible();

	await page.goBack();
	await expect(page).toHaveURL(`${built}/movies?sort=rating`);
	await expect(page.getByLabel("Genre")).toHaveValue("");
	await page.goForward();
	await expect(page.getByLabel("Genre")).toHaveValue("18");
	// Loaded pages are still there on the way back.
	await expect(card(page, "Film page 2")).toBeVisible();

	// A shared link can start further in.
	await page.goto(`${built}/movies?sort=rating&genre=18&page=2`);
	await expect(card(page, "Film page 2")).toBeVisible();
	await expect(page.getByLabel("Genre")).toHaveValue("18");
	await expect(page.getByRole("link", { name: "Top rated" })).toHaveAttribute("aria-current", "page");
	expect(errors).toEqual([]);
});

test("S04.7 a slow old search cannot replace a newer one", async ({ page }) => {
	const errors = await open(page, "/search");
	const box = page.getByLabel("Title");
	const slow = page.waitForRequest((request) => request.url().includes("q=slowold"));
	await box.fill("slowold");
	await slow;
	await box.fill("newer");
	await expect(card(page, "Result for newer")).toBeVisible();
	// Longer than the fake server holds the old answer.
	await page.waitForTimeout(1800);
	await expect(card(page, "Result for newer")).toBeVisible();
	await expect(card(page, "Result for slowold")).toHaveCount(0);
	await expect(page).toHaveURL(`${built}/search?q=newer`);
	await evidence(page, "search-results");

	await page.getByRole("link", { name: "Anime", exact: true }).last().click();
	await expect(page).toHaveURL(`${built}/search?q=newer&type=anime`);
	await expect(card(page, "Tokyo Ink Series")).toBeVisible();
	await expect(card(page, "Western Cartoon Series")).toHaveCount(0);
	await page.goBack();
	await expect(box).toHaveValue("newer");
	await expect(card(page, "Result for newer")).toBeVisible();
	expect(errors).toEqual([]);
});

// S24: the typing delay outlived Enter and took an opened title back to the search.
test("S04.7 a title opened right after Enter stays open", async ({ page }) => {
	await page.clock.install();
	const errors = await open(page, "/search");
	// The title stays loading, so the search page is still there when the delay ends.
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(`${built}/api/catalog/titles/**`, async (route) => {
		await held;
		await route.fallback();
	});
	await page.clock.pauseAt(Date.now() + 60_000);
	const box = page.getByLabel("Title");
	await box.fill("newer");
	await box.press("Enter");
	const result = page.getByRole("main").getByRole("link", { name: /Result for newer/ });
	// Small steps: the results must show before the 300 ms delay ends.
	await expect(async () => {
		await page.clock.runFor(10);
		await expect(result).toBeVisible({ timeout: 100 });
	}).toPass();
	await result.click();
	await expect(page).toHaveURL(`${built}/title/movie/900`);
	await page.clock.runFor(1000);
	await expect(page).toHaveURL(`${built}/title/movie/900`);
	release();
	await page.clock.resume();
	expect(errors).toEqual([]);
});

test("S04.3 without a catalogue the pages offer retry", async ({ page }) => {
	await page.route(`${built}/api/catalog/**`, (route) =>
		route.fulfill({
			status: 503,
			json: { error: { code: "CATALOG_UNAVAILABLE", message: "Unavailable." } },
		}),
	);
	await page.goto(`${built}/anime`);
	await expect(page.getByRole("heading", { name: "The catalogue did not respond" })).toBeVisible();
});

test("sample mode labels itself and shows its own art", async ({ page }) => {
	const errors = await open(page, "/anime", ports.api);
	await expect(page.getByRole("banner").getByText("Sample")).toBeVisible();
	const poster = page.getByRole("img", { name: "Paper Moon Radio poster" });
	await poster.scrollIntoViewIfNeeded();
	await expect.poll(() => poster.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
	await evidence(page, "anime-sample");
	expect(errors).toEqual([]);
});

test("S04.6 the client bundle holds no key and no TMDB API address", async () => {
	const root = "apps/web/.output/public";
	const files = (await readdir(root, { recursive: true })).filter((file) => file.endsWith(".js"));
	expect(files.length).toBeGreaterThan(0);
	for (const file of files) {
		const source = await readFile(join(root, file), "utf8");
		for (const secret of ["TMDB_API_KEY", "api.themoviedb.org", "api_key", fakeKeys.v3, fakeKeys.bearer]) {
			expect(source.includes(secret), `${file} contains ${secret}`).toBe(false);
		}
	}
});
