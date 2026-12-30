import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// S05. `live` renders on the server from the fake TMDB; `sample` from the sample catalogue.
const live = `http://localhost:${ports.liveWeb}`;
const sample = `http://localhost:${ports.builtWeb}`;

let visitor = 0;

async function open(page: Page, origin: string, path: string) {
	const address = `198.51.101.${(test.info().project.name === "phone" ? 120 : 20) + visitor++}`;
	const api = origin === live ? ports.catalogApi : ports.api;
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.route(`${origin}/api/**`, async (route) => {
		const url = new URL(route.request().url());
		try {
			const response = await route.fetch({
				url: `http://127.0.0.1:${api}${url.pathname}${url.search}`,
				headers: {
					...(await route.request().allHeaders()),
					"x-real-ip": address,
				},
			});
			await route.fulfill({ response });
		} catch {
			// The page moved on.
		}
	});
	await page.goto(`${origin}${path}`);
	await page.waitForLoadState("networkidle");
	return errors;
}

async function evidence(page: Page, name: string) {
	if (!process.env.EVIDENCE) return;
	await page.screenshot({
		path: `docs/design-system/evidence/rendered/title-${name}-${test.info().project.name}.png`,
		fullPage: true,
		animations: "disabled",
	});
}

const axe = async (page: Page) =>
	expect(
		(await new AxeBuilder({ page }).analyze()).violations.map(
			(v) => `${v.id} ${v.nodes[0]?.target}`,
		),
	).toEqual([]);

test("S05.1 /title/tv/1396/season/1 renders its own episode list on direct load and by click (W1)", async ({
	page,
	request,
}) => {
	// The server's own HTML has the episodes: no client rendering needed.
	const html = await (await request.get(`${live}/title/tv/1396/season/1`)).text();
	expect(html).toContain("Pilot");

	const errors = await open(page, live, "/title/tv/1396/season/1");
	const episodes = page.getByRole("region", { name: "Season 1 episodes" });
	await expect(episodes.getByText("Pilot")).toBeVisible();
	await expect(episodes.getByRole("listitem")).toHaveCount(3);
	await expect(episodes.getByText("Not aired")).toHaveCount(1);
	// A visitor sees the same controls; using one asks them to sign in (tracking.spec.ts).
	await expect(page.getByRole("button", { name: "Mark watched" })).toHaveCount(1);

	await page.getByRole("link", { name: "All seasons" }).click();
	await expect(page).toHaveURL(`${live}/title/tv/1396`);
	await expect(page.getByText("Series Stream")).toBeVisible();
	await expect(page.getByText("Streaming data by JustWatch")).toBeVisible();
	await expect(page.getByRole("link", { name: "See options on TMDB" })).toHaveAttribute(
		"href",
		"https://www.themoviedb.org/tv/1396/watch?locale=US",
	);
	// The fake TMDB has no art: the fallback tile must stay readable on a colour block.
	await axe(page);
	await evidence(page, "series");
	await page.getByRole("link", { name: /^Season 1/ }).click();
	await expect(page).toHaveURL(`${live}/title/tv/1396/season/1`);
	await expect(
		page.getByRole("region", { name: "Season 1 episodes" }).getByText("Pilot"),
	).toBeVisible();
	expect(errors).toEqual([]);
});

test("a long season is a number grid with the list still selectable", async ({ page }) => {
	const errors = await open(page, sample, "/title/tv/900000219/season/1");
	await expect(page.getByRole("button", { name: "Episode 64, not watched" })).toBeVisible();
	await page.getByRole("button", { name: "Episode 41, not watched" }).click();
	await expect(page.getByRole("status").getByText("Chapter 41")).toBeVisible();
	await axe(page);
	await evidence(page, "season-grid");
	await page.getByRole("link", { name: "List", exact: true }).click();
	await expect(page).toHaveURL(`${sample}/title/tv/900000219/season/1?view=list`);
	await expect(
		page.getByRole("region", { name: "Season 1 episodes" }).getByRole("listitem"),
	).toHaveCount(64);
	await evidence(page, "season-list");
	expect(errors).toEqual([]);
});

test("a poster opens its title; a film shows its facts and an empty region says so", async ({
	page,
}) => {
	const errors = await open(page, sample, "/movies");
	await page.getByRole("link", { name: /Salt Water/ }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Salt Water" })).toBeVisible();
	await expect(page.getByText("No providers listed for this region.")).toBeVisible();
	await expect(page.getByText("Streaming data by JustWatch")).toBeVisible();
	await axe(page);
	await evidence(page, "film");
	expect(errors).toEqual([]);
});

test("S05.6 title pages have their own page title, description and social image", async ({
	page,
	request,
}) => {
	const html = await (await request.get(`${sample}/title/movie/900000101`)).text();
	expect(html).toContain("<title>Red Meridian (2026) · Nocturne</title>");
	expect(html).toContain(`content="${sample}/art/fixtures/900000101.svg"`);

	await open(page, live, "/title/tv/1396");
	await expect(page).toHaveTitle("The Chemistry Series (2023) · Nocturne");
	for (const [selector, content] of [
		['meta[name="description"]', "The Chemistry Series overview."],
		['meta[property="og:description"]', "The Chemistry Series overview."],
		['meta[property="og:title"]', "The Chemistry Series (2023) · Nocturne"],
		['meta[property="og:image"]', `${live}/og.jpg`],
	] as const) {
		await expect(page.locator(selector)).toHaveAttribute("content", content);
	}
	await open(page, live, "/title/tv/1396/season/2");
	await expect(page).toHaveTitle("The Chemistry Series, Season 2 · Nocturne");
});

test("unknown titles are the 404 page", async ({ page }) => {
	for (const path of ["/title/movie/999999", "/title/book/1", "/title/movie/1396/season/1"]) {
		await open(page, live, path);
		await expect(page.getByRole("heading", { name: "This page does not exist" })).toBeVisible();
	}
});
