import { expect, test } from "@playwright/test";

import { account, check, goto, pageErrors, posters, save, accounts, width } from "./helpers";

test("@live c02 sign up, onboarding, sign out and in, search, browse, title, season, providers, credits", async ({
	page,
}) => {
	const errors = pageErrors(page);
	// Signs up and onboards through the forms the first time.
	const me = await account(page);
	await goto(page, "/discover");
	await expect(page.getByRole("heading", { name: "Trending films" })).toBeVisible();
	await posters(page, "discover");
	await page.reload();
	await expect(page.getByRole("heading", { name: "Trending films" })).toBeVisible();
	await check(page, "c02-discover");

	await goto(page, "/settings");
	await page.getByRole("main").getByRole("button", { name: "Sign out", exact: true }).click();
	await expect(page).toHaveURL(/\/login$/);
	await goto(page, "/discover");
	await expect(page).toHaveURL(/\/login\?redirect=%2Fdiscover$/);
	await page.getByLabel("Email").fill(me.email);
	await page.getByLabel("Password").fill("not-the-password");
	await page.getByRole("button", { name: "Sign in" }).click();
	await expect(page.getByText("That email and password do not match.")).toBeVisible();
	await page.getByLabel("Password").fill(me.password);
	await page.getByRole("button", { name: "Sign in" }).click();
	await expect(page).toHaveURL(/\/discover$/);
	save({ ...accounts(), [`${width()}-main`]: { ...me, cookies: await page.context().cookies() } });

	for (const path of ["/movies", "/series", "/anime"]) {
		await goto(page, path);
		await expect(page.getByRole("main").locator('a[href^="/title/"]').first()).toBeVisible();
		await expect(page.getByRole("banner").getByText("Sample")).toHaveCount(0);
		await posters(page, path);
		await check(page, `c02${path.replace("/", "-")}`);
	}

	await goto(page, "/search");
	await page.getByRole("searchbox").fill("Breaking Bad");
	await page.getByRole("main").locator('a[href="/title/tv/1396"]').first().click();
	await expect(page.getByRole("heading", { level: 1, name: "Breaking Bad" })).toBeVisible();
	await expect(page).toHaveTitle("Breaking Bad (2008) · Nocturne");
	await expect(page.getByText("Streaming data by JustWatch")).toBeVisible();
	await posters(page, "series page");
	await check(page, "c02-series-title");
	await page.getByRole("link", { name: /^Season 1/ }).click();
	await expect(page).toHaveURL(/\/title\/tv\/1396\/season\/1$/);
	const episodes = page.getByRole("region", { name: "Season 1 episodes" });
	await expect(episodes.getByRole("listitem")).toHaveCount(7);
	await expect(episodes.getByText("Episode 1: Pilot")).toBeVisible();
	await check(page, "c02-season");

	await goto(page, "/title/movie/550");
	await expect(page.getByRole("heading", { level: 1, name: "Fight Club" })).toBeVisible();
	await expect(page.getByText("Streaming data by JustWatch")).toBeVisible();
	await check(page, "c02-film-title");

	await goto(page, "/credits");
	await expect(page.getByRole("main")).toContainText(
		"This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.",
	);
	await expect(page.getByRole("main")).toContainText("JustWatch");
	await check(page, "c02-credits");
	expect(errors).toEqual([]);
});
