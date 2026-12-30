import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// S09 (c04: friends), on the dev server with the sample catalogue.
const web = `http://localhost:${ports.devWeb}`;

async function goto(page: Page, path: string) {
	const response = await page.goto(`${web}${path}`);
	await page.waitForLoadState("networkidle");
	return response;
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

/** Signs up in its own browser context and takes a handle. */
async function member(page: Page, handle: string, address: string) {
	await page.setExtraHTTPHeaders({ "x-real-ip": address });
	await goto(page, "/signup");
	await page.getByLabel("Name").fill(handle);
	await page.getByLabel("Email").fill(`s09-${handle}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);
	const saved = await page.request.patch(`${web}/api/me/profile`, {
		data: { handle },
		headers: { origin: web },
	});
	expect(saved.status()).toBe(200);
}

const region = (page: Page, name: string) => page.getByRole("region", { name });
const row = (page: Page, section: string, handle: string) =>
	region(page, section).getByRole("listitem").filter({ hasText: `@${handle}` });

async function find(page: Page, handle: string) {
	await page.getByLabel("Find by handle").fill(handle);
	await page.getByRole("button", { name: "Search", exact: true }).last().click();
}

test("S09.1 and S09.5 request, accept, see each other, unfriend and block", async ({
	page,
	browser,
}) => {
	const phone = test.info().project.name === "phone";
	const tag = `${phone ? "p" : "d"}${Date.now().toString(36).slice(-6)}`;
	const [ana, ben] = [`ana_${tag}`, `ben_${tag}`];
	const errors: string[] = [];
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const other = await context.newPage();
	for (const each of [page, other]) each.on("pageerror", (error) => errors.push(error.message));
	await member(page, ana, phone ? "198.51.109.2" : "198.51.109.1");
	await member(other, ben, phone ? "198.51.109.4" : "198.51.109.3");

	// Reached from the profile.
	await goto(page, "/settings");
	await page.getByRole("link", { name: "Friends" }).click();
	await expect(page).toHaveURL(`${web}/friends`);
	await expect(page.getByRole("heading", { name: "No friends yet" })).toBeVisible();
	await check(page, "friends-empty");

	await find(page, "nobody_like_this");
	await expect(region(page, "Search results")).toContainText("No handle starts with");
	await find(page, ben);
	await row(page, "Search results", ben).getByRole("button", { name: `Add @${ben}` }).click();
	await expect(row(page, "Search results", ben)).toContainText("You sent a request");

	await goto(other, "/friends/requests");
	await expect(row(other, "Requests to you", ana)).toContainText("Wants to be friends");
	await check(other, "friend-requests");
	await row(other, "Requests to you", ana).getByRole("button", { name: `Accept @${ana}` }).click();
	await expect(other.getByRole("heading", { name: "No requests" })).toBeVisible();

	await goto(other, "/friends");
	await expect(row(other, "Your friends", ana)).toBeVisible();
	await goto(page, "/friends");
	await expect(row(page, "Your friends", ben)).toBeVisible();
	await check(page, "friends");

	// The name opens the profile, where friends see the library summary.
	await row(page, "Your friends", ben).getByRole("link", { name: `@${ben}` }).click();
	await expect(page).toHaveURL(`${web}/u/${ben}`);
	await expect(page.getByRole("heading", { level: 1, name: `@${ben}` })).toBeVisible();
	await expect(region(page, "Library")).toContainText("Completed");
	await check(page, "profile");

	// Unfriend, after saying what is lost.
	await page.getByRole("button", { name: `Unfriend @${ben}` }).click();
	await expect(page.getByRole("alertdialog")).toContainText("library summary");
	await page.getByRole("alertdialog").getByRole("button", { name: "Unfriend" }).click();
	await expect(page.getByRole("button", { name: `Add @${ben}` })).toBeVisible();
	await expect(region(page, "Library")).toHaveCount(0);

	// Block: ana keeps a way back, ben is told nothing and finds no one.
	await page.getByRole("button", { name: `Block @${ben}` }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Block" }).click();
	await expect(page.getByRole("button", { name: `Unblock @${ben}` })).toBeVisible();
	await goto(other, `/u/${ana}`);
	await expect(other.getByRole("heading", { level: 1, name: "No one by that handle" })).toBeVisible();
	await goto(other, `/friends?q=${ana}`);
	await expect(region(other, "Search results")).toContainText("No handle starts with");

	await goto(page, "/friends");
	await row(page, "Blocked", ben).getByRole("button", { name: `Unblock @${ben}` }).click();
	await expect(region(page, "Blocked")).toHaveCount(0);

	expect(errors).toEqual([]);
	await context.close();
});

test("S09.7 /friends/requests renders its own screen on direct load (W1)", async ({ page }) => {
	const phone = test.info().project.name === "phone";
	const tag = `${phone ? "p" : "d"}${Date.now().toString(36).slice(-6)}`;
	await member(page, `cat_${tag}`, phone ? "198.51.109.6" : "198.51.109.5");

	await goto(page, "/friends/requests");
	await expect(page).toHaveURL(`${web}/friends/requests`);
	await expect(page.getByRole("heading", { name: "No requests" })).toBeVisible();
	await expect(page.getByLabel("Find by handle")).toHaveCount(0);

	// And by click, both ways.
	await page.getByRole("navigation", { name: "Friends" }).getByRole("link", { name: /^Friends/ }).click();
	await expect(page.getByLabel("Find by handle")).toBeVisible();
	await page.getByRole("navigation", { name: "Friends" }).getByRole("link", { name: /^Requests/ }).click();
	await expect(page.getByRole("heading", { name: "No requests" })).toBeVisible();
});
