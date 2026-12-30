import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// S06 (c03 track), on the dev server with the sample catalogue.
const web = `http://localhost:${ports.devWeb}`;

async function goto(page: Page, path: string) {
	await page.goto(`${web}${path}`);
	await page.waitForLoadState("networkidle");
}

async function check(page: Page, name: string) {
	await page.evaluate(() =>
		Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
	);
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect(violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
	).toBeLessThanOrEqual(0);
	if (process.env.EVIDENCE) {
		await page.screenshot({
			path: `docs/design-system/evidence/rendered/contact-app-${name}-${test.info().project.name}.png`,
			fullPage: true,
			animations: "disabled",
		});
	}
}

test("S06 c03-track: track, mark episodes, continue watching, library, failed save, remove", async ({
	page,
}) => {
	const phone = test.info().project.name === "phone";
	const run = `${Date.now().toString(36)}${phone ? "p" : "d"}`;
	await page.setExtraHTTPHeaders({ "x-real-ip": phone ? "198.51.102.2" : "198.51.102.1" });
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));

	await goto(page, "/signup");
	await page.getByLabel("Name").fill("Sam");
	await page.getByLabel("Email").fill(`s06-${run}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);

	// Title page: add, then the status menu and the rating.
	await goto(page, "/title/tv/900000201");
	await page.getByRole("button", { name: "Want to watch" }).click();
	await page.getByRole("button", { name: "Want to watch" }).click();
	await page.getByRole("menuitemradio", { name: "On hold" }).click();
	await expect(page.getByRole("button", { name: "On hold" })).toBeVisible();
	await page.getByRole("radio", { name: "8" }).click();
	await expect(page.getByText("Your rating: 8 out of 10")).toBeVisible();
	await page.getByRole("button", { name: "On hold" }).click();
	await page.getByRole("menuitemradio", { name: "Want to watch" }).click();

	// Season page: the first episode starts the series.
	await goto(page, "/title/tv/900000201/season/1");
	const episodes = page.getByRole("region", { name: "Season 1 episodes" });
	await episodes.getByRole("button", { name: "Mark watched" }).click();
	await expect(episodes.getByRole("button", { name: "Watched", exact: true })).toHaveCount(1);
	await episodes.getByRole("button", { name: "Up to here" }).first().click();
	await expect(episodes.getByRole("button", { name: "Watched", exact: true })).toHaveCount(3);
	await check(page, "season-tracked");

	// A failed save rolls the screen back and says so (S06.7).
	await page.route("**/api/tracking/*/episodes", (route) =>
		route.fulfill({
			status: 500,
			json: { error: { code: "INTERNAL", message: "Something went wrong." } },
		}),
	);
	await episodes.getByRole("button", { name: "Mark watched" }).click();
	await expect(page.getByText("Not saved")).toBeVisible();
	await expect(episodes.getByRole("button", { name: "Watched", exact: true })).toHaveCount(3);
	await page.unroute("**/api/tracking/*/episodes");

	await goto(page, "/discover");
	const continuing = page.getByRole("region", { name: "Continue watching" });
	await expect(continuing.getByText("Next episode: season 1, episode 4")).toBeVisible();
	await check(page, "discover-continue");
	await continuing.getByRole("button", { name: "Mark episode watched" }).click();
	await expect(continuing.getByText("Next episode: season 1, episode 5")).toBeVisible();

	await goto(page, "/library");
	await expect(page.getByRole("link", { name: /^Watching 1$/ })).toBeVisible();
	await expect(page.getByRole("link", { name: /Glass Harbour/ })).toContainText("4 of");
	await expect(page.getByRole("link", { name: /Glass Harbour/ })).toContainText("8/10");
	await check(page, "library");
	await page.getByRole("link", { name: "Films", exact: true }).click();
	await expect(page.getByRole("heading", { name: "Nothing in Watching yet" })).toBeVisible();
	await page.getByLabel("Sort by").selectOption("name");
	await expect(page).toHaveURL(`${web}/library?status=watching&type=movie&sort=name`);
	await check(page, "library-empty");

	await goto(page, "/title/tv/900000201");
	await expect(page.getByText("4 of 8 episodes watched")).toBeVisible();
	if (phone) {
		// The synopsis is on the screen once.
		await expect(
			page.getByText("Two sisters run a night ferry").filter({ visible: true }),
		).toHaveCount(1);
	}
	await check(page, "title-tracked");
	await page.getByRole("button", { name: "Remove from library" }).click();
	await expect(page.getByRole("alertdialog")).toContainText("4 watched episodes");
	await page.getByRole("button", { name: "Remove", exact: true }).click();
	await expect(page.getByRole("button", { name: "Want to watch" })).toBeVisible();
	await expect(page.getByText("0 of 8 episodes watched")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("a visitor who tries to track is asked to sign in", async ({ page }) => {
	await goto(page, "/title/tv/900000201/season/1");
	await page
		.getByRole("region", { name: "Season 1 episodes" })
		.getByRole("button", { name: "Mark watched" })
		.click();
	await expect(page).toHaveURL(`${web}/login?redirect=%2Ftitle%2Ftv%2F900000201%2Fseason%2F1`);
	await goto(page, "/library");
	await expect(page).toHaveURL(`${web}/login?redirect=%2Flibrary`);
});

test("the landing film strip changes the stage without leaving the page", async ({ page }) => {
	await goto(page, "/");
	const strip = page.getByRole("list", { name: "Trending this week" });
	await expect(strip.getByRole("button")).toHaveCount(5);
	expect(await strip.evaluate((el) => el.scrollLeft)).toBe(0);
	const second = strip.getByRole("button").nth(1);
	const name = (await second.locator(".truncate").first().textContent()) ?? "";
	await second.click();
	await expect(second).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByRole("region", { name })).toBeVisible();
	await expect(page).toHaveURL(`${web}/`);
});
