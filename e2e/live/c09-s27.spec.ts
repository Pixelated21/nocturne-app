import { expect, type Page, test } from "@playwright/test";

import { account, accounts, api, forget, goto, ok, pageErrors, save, width } from "./helpers";

// The S27 QA findings, replayed on the deployed site. L7 is in c05 and T1 is c03.
const series = "/title/tv/1399";
const film = "/title/movie/680";

test("@live S27 M1 L1 L8 L9: progress, a stale tab, specials and a bad season", async ({ page }) => {
	const errors = pageErrors(page);
	await account(page);
	await forget(page, ["tv/1399", "tv/1396"]);

	await goto(page, series);
	const stale = await page.context().newPage();
	await goto(stale, series);
	await page.getByRole("button", { name: "Want to watch" }).click();
	await expect(page.getByRole("button", { name: "Want to watch" })).toBeVisible();
	await goto(page, `${series}/season/1`);
	const episodes = page.getByRole("region", { name: "Season 1 episodes" });
	await episodes.getByRole("button", { name: "Mark watched" }).click();
	await expect(episodes.getByRole("button", { name: "Watched", exact: true })).toHaveCount(1);

	// L1: the other tab still offers to add it.
	await stale.getByRole("button", { name: "Want to watch" }).click();
	await expect(stale.getByRole("button", { name: "Watching" })).toBeVisible();
	await expect(stale.getByText("Already in your library")).toBeVisible();
	await stale.close();

	// M1: a double click while saving marks one episode and stays on Home.
	await goto(page, "/discover");
	const continuing = page.getByRole("region", { name: "Continue watching" });
	await expect(continuing.getByText("Next episode: season 1, episode 2")).toBeVisible();
	let release = () => {};
	const held = new Promise<void>((done) => {
		release = done;
	});
	await page.route("**/api/tracking/*/episodes", async (route) => {
		await held;
		await route.continue();
	});
	const details = continuing.getByRole("link", { name: "Details" });
	const before = await details.boundingBox();
	await continuing.getByRole("button", { name: "Mark episode watched" }).dblclick();
	await expect(continuing.getByRole("button", { name: "Saving" })).toBeDisabled();
	expect(await details.boundingBox()).toEqual(before);
	release();
	await expect(continuing.getByText("Next episode: season 1, episode 3")).toBeVisible();
	await page.unroute("**/api/tracking/*/episodes");
	await continuing.getByRole("button", { name: "Mark episode watched" }).dblclick();
	await page.waitForLoadState("networkidle");
	await expect(continuing.getByText("Next episode: season 1, episode 4")).toBeVisible();
	await expect(page).toHaveURL(/\/discover$/);

	// L8
	for (const path of [series, `${series}/season/0`]) {
		await goto(page, path);
		await expect(page.getByRole("main").getByText("Specials").first()).toBeVisible();
		await expect(page.getByRole("main").getByText(/Season 0\b/)).toHaveCount(0);
		expect(await page.title()).not.toMatch(/Season 0\b/);
	}

	// L9
	for (const path of [`${series}/season/abc`, "/title/movie/550/season/1"]) {
		const response = await goto(page, path);
		expect(response?.status()).toBe(404);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(["This page does not exist"]);
	}
	await forget(page, ["tv/1399"]);
	expect(errors).toEqual([]);
});

test("@live S27 L2 L10 L11: rating, a long list name and Load more", async ({ page }) => {
	const errors = pageErrors(page);
	await account(page);
	await forget(page, ["movie/680", "tv/1399"]);

	for (const [path, status] of [
		[film, "Completed"],
		[series, "Watching"],
	] as const) {
		await goto(page, path);
		await page.getByRole("radio", { name: "8" }).click();
		await expect(page.getByText("Your rating: 8 out of 10")).toBeVisible();
		await expect(page.getByRole("button", { name: status, exact: true })).toBeVisible();
	}
	await goto(page, "/activity?scope=me");
	await expect(page.getByRole("main").getByText(/rated Pulp Fiction/).first()).toBeVisible();
	await expect(page.getByRole("main").getByText(/wants to watch (Pulp Fiction|Game of Thrones)/)).toHaveCount(0);

	await ok(page, "POST", "/api/lists", { name: "W".repeat(70) });
	await goto(page, "/activity?scope=me");
	const row = page.getByRole("link", { name: /made the list WWW/ });
	await expect(row).toBeVisible();
	expect(await row.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
	).toBeLessThanOrEqual(0);
	await forget(page, ["movie/680", "tv/1399"]);

	for (const path of ["/movies", "/series", "/anime"]) {
		await goto(page, path);
		const cards = page.getByRole("main").locator('a[href^="/title/"]');
		const first = await cards.count();
		await page.getByRole("button", { name: "Load more" }).click();
		await expect.poll(() => cards.count(), { message: path }).toBeGreaterThan(first);
		await expect(page.getByText(/Page \d+ of \d+/)).toHaveCount(0);
	}
	expect(errors).toEqual([]);
});

test("@live S27 L3 L4: the destination survives sign-in and sign-up", async ({ page, browser }) => {
	const errors = pageErrors(page);
	const me = await account(page);
	for (const path of ["/login", "/signup"]) {
		await goto(page, path);
		await expect(page).toHaveURL(/\/discover$/);
	}

	const fresh = async () => {
		const context = await browser.newContext({ viewport: page.viewportSize() });
		const visitor = await context.newPage();
		visitor.on("pageerror", (error) => errors.push(error.message));
		return { context, visitor };
	};
	const back = await fresh();
	await goto(back.visitor, "/friends");
	await expect(back.visitor).toHaveURL(/\/login\?redirect=%2Ffriends$/);
	await back.visitor.getByLabel("Email").fill(me.email);
	await back.visitor.getByLabel("Password").fill(me.password);
	await back.visitor.getByRole("button", { name: "Sign in" }).click();
	await expect(back.visitor).toHaveURL(/\/friends$/);
	await back.context.close();

	const made = await fresh();
	const handle = `s27_${width()[0]}${Date.now().toString(36).slice(-7)}`;
	const extra = { email: `${handle}@example.test`, password: `Pw-${handle}-${Math.random().toString(36)}`, handle };
	await goto(made.visitor, film);
	await made.visitor.getByRole("button", { name: "Want to watch" }).click();
	await expect(made.visitor).toHaveURL(`${new URL(made.visitor.url()).origin}/login?redirect=${encodeURIComponent(film)}`);
	await made.visitor.getByRole("link", { name: /Need an account/ }).click();
	await made.visitor.getByLabel("Name").fill("S27 test");
	await made.visitor.getByLabel("Email").fill(extra.email);
	await made.visitor.getByLabel("Password").fill(extra.password);
	await made.visitor.getByRole("button", { name: "Create account" }).click();
	await expect(made.visitor).toHaveURL(/\/onboarding/);
	// Recorded at once, so that cleanup deletes it.
	save({ ...accounts(), [`${width()}-redirect`]: { ...extra, cookies: await made.context.cookies() } });
	await made.visitor.getByRole("button", { name: "Skip" }).click();
	await expect(made.visitor).toHaveURL(new RegExp(`${film}$`));
	await made.context.close();
	expect(errors).toEqual([]);
});

test("@live S27 L5 L12: a refused message is kept; an ended public party says so", async ({ page, browser }) => {
	const errors = pageErrors(page);
	await account(page);
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const guest = await context.newPage();
	guest.on("pageerror", (error) => errors.push(error.message));
	await account(guest, "friend");

	await goto(page, "/parties/new");
	const name = `S27 ${width()} ${Date.now().toString(36).slice(-5)}`;
	await page.getByLabel("Name").fill(name);
	await page.getByRole("button", { name: "Create party" }).click();
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	const input = page.getByRole("textbox", { name: "Message" });
	await expect(page.getByRole("button", { name: "Voice off" })).toBeEnabled();
	for (let i = 1; i <= 8; i += 1) {
		await input.fill(`quick ${i}`);
		await input.press("Enter");
	}
	const kept = page.getByRole("list", { name: "Not sent" });
	await expect(kept).toContainText("quick 8");
	const refused = await kept.getByRole("listitem").count();
	await page.waitForTimeout(5500);
	await kept.getByRole("button", { name: "Send again: quick 8" }).click();
	await expect(page.getByRole("list", { name: "Messages" })).toContainText("quick 8");
	await expect(kept.getByRole("listitem")).toHaveCount(refused - 1);

	await goto(guest, new URL(page.url()).pathname);
	await expect(guest.getByRole("button", { name: "Join party" })).toBeVisible();
	await page.getByRole("button", { name: "End party" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "End party" }).click();
	await expect(page.getByText("This party has ended")).toBeVisible();
	await expect(guest.getByRole("heading", { name: "This party is no longer open" })).toBeVisible({ timeout: 30_000 });
	await expect(guest.getByText(/private party needs its code/)).toHaveCount(0);
	await context.close();
	expect(errors).toEqual([]);
});

async function ready(page: Page) {
	await goto(page, "/settings/import");
	const again = page.getByRole("link", { name: "Import a file" });
	const cancel = page.getByRole("button", { name: "Cancel import" });
	const input = page.getByLabel("Letterboxd ZIP or AniList JSON");
	await expect(again.or(cancel).or(input).first()).toBeVisible();
	if (await cancel.isVisible()) {
		await cancel.click();
		await page.getByRole("button", { name: "Cancel the import" }).click();
	}
	await expect(again.or(input).first()).toBeVisible();
	if (await again.isVisible()) await again.click();
	return input;
}

// Uses up this account's imports for the day, so it runs on the friend account.
test("@live S27 L6: refused files do not count, and the limit shows a countdown", async ({ page }) => {
	await account(page, "friend");
	const header = "Date,Name,Year,Letterboxd URI\n";
	for (const [name, body] of [
		["empty.csv", ""],
		["notes.txt", "hello"],
		["watched.csv", header],
		["export.zip", "PK\u0003\u0004damaged"],
		["gdpr_data.json", "{"],
	] as const) {
		const input = await ready(page);
		await input.setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from(body) });
		await page.getByRole("button", { name: "Upload" }).click();
		await expect(page.getByRole("alert"), name).toBeVisible();
		await expect(page).toHaveURL(/\/settings\/import$/);
	}
	const upload = async () => {
		const input = await ready(page);
		await input.setInputFiles({
			name: "watched.csv",
			mimeType: "text/csv",
			buffer: Buffer.from(`${header}2026-01-03,Heat,1995,s27-1\n`),
		});
		await page.getByRole("button", { name: "Upload" }).click();
	};
	for (let i = 1; i <= 5; i += 1) {
		await upload();
		await expect(page, `good file ${i}`).toHaveURL(/\/settings\/import\/.+/);
	}
	await upload();
	await expect(page.getByRole("alert")).toContainText(/Try again in (23|24) hours/);
	await expect(page.getByRole("button", { name: /^Upload \(.*hours?\)$/ })).toBeDisabled();
	expect((await api(page, "GET", "/api/me")).status).toBe(200);
});
