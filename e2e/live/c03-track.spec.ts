import { expect, test } from "@playwright/test";

import { account, check, forget, goto, pageErrors, width } from "./helpers";

const series = "/title/tv/1396";
const film = "/title/movie/550";

test("@live c03 track, progress, library, rate, review, list and share", async ({ page, browser }) => {
	const errors = pageErrors(page);
	await account(page);
	await forget(page, ["tv/1396", "movie/550"]);

	await goto(page, series);
	await page.getByRole("button", { name: "Want to watch" }).click();
	await page.getByRole("button", { name: "Want to watch" }).click();
	await page.getByRole("menuitemradio", { name: "On hold" }).click();
	await expect(page.getByRole("button", { name: "On hold" })).toBeVisible();
	await page.getByRole("radio", { name: "8" }).click();
	await expect(page.getByText("Your rating: 8 out of 10")).toBeVisible();
	await page.getByRole("button", { name: "On hold" }).click();
	await page.getByRole("menuitemradio", { name: "Want to watch" }).click();

	await goto(page, `${series}/season/1`);
	const episodes = page.getByRole("region", { name: "Season 1 episodes" });
	const watched = episodes.getByRole("button", { name: "Watched", exact: true });
	await episodes.getByRole("button", { name: "Mark watched" }).click();
	await expect(watched).toHaveCount(1);
	await episodes.getByRole("button", { name: "Up to here" }).first().click();
	await expect(watched).toHaveCount(3);
	await check(page, "c03-season-tracked");

	await goto(page, "/discover");
	const continuing = page.getByRole("region", { name: "Continue watching" });
	// With more than one series in progress, the film strip chooses which is on the stage.
	const frame = continuing.getByRole("button", { name: /Breaking Bad/ });
	if (await frame.count()) await frame.click();
	await expect(continuing.getByText("Next episode: season 1, episode 4")).toBeVisible();
	await continuing.getByRole("button", { name: "Mark episode watched" }).click();
	await expect(continuing.getByText("Next episode: season 1, episode 5")).toBeVisible();

	await goto(page, "/library");
	const entry = page.getByRole("main").getByRole("link", { name: /Breaking Bad/ });
	await expect(entry).toContainText("4 of");
	await expect(entry).toContainText("8/10");
	await check(page, "c03-library");

	// Rate and review a film, then take the review away again.
	await goto(page, film);
	await page.getByRole("button", { name: "Want to watch" }).click();
	await page.getByRole("radio", { name: "9" }).click();
	await expect(page.getByText("Your rating: 9 out of 10")).toBeVisible();
	const reviews = page.getByRole("region", { name: "Reviews" });
	await reviews.getByRole("button", { name: "Write a review" }).click();
	const text = `S24 live check ${width()}. <b>not bold</b>`;
	await reviews.getByRole("textbox", { name: "Your review" }).fill(text);
	await reviews.getByRole("button", { name: "Post review" }).click();
	const mine = reviews.getByRole("article").filter({ hasText: "Your review" });
	await expect(mine).toContainText(text);
	await expect(mine).toContainText("9/10");
	await expect(mine.locator("b")).toHaveCount(0);
	await check(page, "c03-review");
	await mine.getByRole("button", { name: "Delete review" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
	await expect(reviews.getByRole("button", { name: "Write a review" })).toBeVisible();

	await page.getByRole("button", { name: "Add to list" }).click();
	await page.getByRole("menuitem", { name: "New list" }).click();
	await page.getByLabel("Name").fill("S24 list");
	await page.getByRole("button", { name: "Create list" }).click();
	await expect(page.getByRole("heading", { level: 2, name: "S24 list" })).toBeVisible();
	const rows = page.getByRole("list", { name: "Titles in this list" }).getByRole("listitem");
	await expect(rows).toHaveCount(1);
	await page.getByRole("button", { name: "Share", exact: true }).click();
	const link = page.getByRole("link", { name: /\/l\// });
	await expect(link).toBeVisible();
	const shared = (await link.getAttribute("href")) as string;
	await check(page, "c03-list");

	const context = await browser.newContext({ viewport: page.viewportSize() });
	const visitor = await context.newPage();
	visitor.on("pageerror", (error) => errors.push(error.message));
	expect((await goto(visitor, shared))?.status()).toBe(200);
	await expect(visitor.getByRole("heading", { level: 1, name: "S24 list" })).toBeVisible();
	await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
	expect(await visitor.content()).not.toContain("@example.test");
	await check(visitor, "c03-shared-list");
	await page.getByRole("button", { name: "Sharing on" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Turn off link" }).click();
	await expect(link).toHaveCount(0);
	expect((await goto(visitor, shared))?.status()).toBe(404);
	await context.close();

	await goto(page, series);
	await page.getByRole("button", { name: "Remove from library" }).click();
	await page.getByRole("button", { name: "Remove", exact: true }).click();
	await expect(page.getByRole("button", { name: "Want to watch" })).toBeVisible();
	expect(errors).toEqual([]);
});
