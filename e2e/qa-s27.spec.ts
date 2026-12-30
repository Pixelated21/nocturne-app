import { expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// The S27 QA findings that only a browser shows. Dev server, sample catalogue.
const web = `http://localhost:${ports.devWeb}`;
const series = "/title/tv/900000201";

async function goto(page: Page, path: string) {
	await page.goto(`${web}${path}`);
	await page.waitForLoadState("networkidle");
}

function visitor(page: Page, address: number) {
	const run = `${Date.now().toString(36)}${test.info().project.name}${address}`;
	return page
		.setExtraHTTPHeaders({ "x-real-ip": `198.51.107.${address + (test.info().project.name === "phone" ? 100 : 0)}` })
		.then(() => `s27-${run}@example.test`);
}

async function fill(page: Page, email: string) {
	await page.getByLabel("Name").fill("Quinn");
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
}

async function signUp(page: Page, address: number) {
	const email = await visitor(page, address);
	await goto(page, "/signup");
	await fill(page, email);
	await expect(page).toHaveURL(/\/onboarding$/);
	return email;
}

test("S27 L3 and L4: the destination survives sign-up and sign-in; the forms are not shown twice", async ({ page }) => {
	const email = await visitor(page, 1);

	await goto(page, series);
	await page.getByRole("button", { name: "Want to watch" }).click();
	await expect(page).toHaveURL(`${web}/login?redirect=${encodeURIComponent(series)}`);
	await page.getByRole("link", { name: /Need an account/ }).click();
	await fill(page, email);
	await expect(page).toHaveURL(/\/onboarding/);
	await page.getByRole("button", { name: "Skip" }).click();
	await expect(page).toHaveURL(`${web}${series}`);

	// L4: signed in, neither form is offered.
	for (const path of ["/login", "/signup"]) {
		await page.goto(`${web}${path}`);
		await expect(page).toHaveURL(`${web}/discover`);
	}

	// Leave the app first: a request still in flight would answer 401 and navigate on its own.
	await page.goto("about:blank");
	await page.context().clearCookies();
	await goto(page, "/friends");
	await expect(page).toHaveURL(`${web}/login?redirect=%2Ffriends`);
	await page.getByLabel("Email").fill(email);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Sign in" }).click();
	await expect(page).toHaveURL(`${web}/friends`);
});

test("S27 M1 and L1: a double click marks one episode and stays; a stale tab keeps Watching", async ({ page }) => {
	await signUp(page, 2);
	await goto(page, series);
	const stale = await page.context().newPage();
	await goto(stale, series);

	await goto(page, `${series}/season/1`);
	const episodes = page.getByRole("region", { name: "Season 1 episodes" });
	await episodes.getByRole("button", { name: "Mark watched" }).click();
	await expect(episodes.getByRole("button", { name: "Watched", exact: true })).toHaveCount(1);

	// L1: the other tab still offers to add it.
	await stale.getByRole("button", { name: "Want to watch" }).click();
	await expect(stale.getByRole("button", { name: "Watching" })).toBeVisible();
	await expect(stale.getByText("Already in your library")).toBeVisible();
	await stale.close();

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
	await expect(page).toHaveURL(`${web}/discover`);

	// A quick double click, with nothing held back, still marks one.
	await page.unroute("**/api/tracking/*/episodes");
	await continuing.getByRole("button", { name: "Mark episode watched" }).dblclick();
	await page.waitForLoadState("networkidle");
	await expect(continuing.getByText("Next episode: season 1, episode 4")).toBeVisible();
});

test("S27 L6: a refused upload shows a countdown and disables the button", async ({ page }) => {
	await signUp(page, 3);
	await page.route("**/api/imports", (route) =>
		route.request().method() === "POST"
			? route.fulfill({
					status: 429,
					json: { error: { code: "RATE_LIMITED", message: "Five imports a day is the limit.", retryAfter: 86_400 } },
				})
			: route.continue(),
	);
	await goto(page, "/settings/import");
	await page.locator("#file").setInputFiles({ name: "watched.csv", mimeType: "text/csv", buffer: Buffer.from("x") });
	await page.getByRole("button", { name: "Upload" }).click();
	await expect(page.getByRole("alert")).toContainText("Try again in 24 hours.");
	await expect(page.getByRole("button", { name: "Upload (24 hours)" })).toBeDisabled();
});

test("S27 L9: a bad season address is one 404 page", async ({ page }) => {
	for (const path of [`${series}/season/abc`, "/title/movie/900000101/season/1"]) {
		const response = await page.goto(`${web}${path}`);
		await page.waitForLoadState("networkidle");
		expect(response?.status()).toBe(404);
		await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page does not exist");
	}
});

test("S27 L10: a long one-word list name wraps in activity", async ({ page }) => {
	await signUp(page, 4);
	const made = await page.request.post(`${web}/api/lists`, { data: { name: "W".repeat(70) }, headers: { origin: web } });
	expect(made.status()).toBe(200);
	await goto(page, "/activity?scope=me");
	const row = page.getByRole("link", { name: /made the list/ });
	await expect(row).toBeVisible();
	expect(await row.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
});
