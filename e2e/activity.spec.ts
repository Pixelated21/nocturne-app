import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// S10 (c04: activity and notifications), on the dev server with the sample catalogue.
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

const write = async (page: Page, method: "post" | "put" | "patch" | "delete", path: string, data?: object) => {
	const response = await page.request[method](`${web}${path}`, { data, headers: { origin: web } });
	expect(response.status(), path).toBe(200);
	return response.json();
};

async function member(page: Page, handle: string, address: string) {
	await page.setExtraHTTPHeaders({ "x-real-ip": address });
	await goto(page, "/signup");
	await page.getByLabel("Name").fill(handle);
	await page.getByLabel("Email").fill(`s10-${handle}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);
	await write(page, "patch", "/api/me/profile", { handle });
}

const badge = (page: Page, unread: number) =>
	page.getByRole("link", { name: `Notifications, ${unread} unread` });

test("S10.3 and S10.4 notifications, the badge and the friends' feed", async ({ page, browser }) => {
	const phone = test.info().project.name === "phone";
	const tag = `${phone ? "p" : "d"}${Date.now().toString(36).slice(-6)}`;
	const [ana, ben] = [`ana_${tag}`, `ben_${tag}`];
	const errors: string[] = [];
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const other = await context.newPage();
	for (const each of [page, other]) each.on("pageerror", (error) => errors.push(error.message));
	// A clock the test can move, to see the badge ask again after a minute.
	await page.clock.install();
	await member(page, ana, phone ? "198.51.110.2" : "198.51.110.1");
	await member(other, ben, phone ? "198.51.110.4" : "198.51.110.3");

	await goto(page, "/notifications");
	await expect(page.getByRole("heading", { name: "No notifications" })).toBeVisible();
	await check(page, "notifications-empty");
	await goto(page, "/activity");
	await expect(page.getByRole("heading", { name: "Nothing from friends yet" })).toBeVisible();
	await check(page, "activity-empty");

	await write(page, "post", "/api/friends/requests", { handle: ben });
	await goto(other, "/notifications");
	await expect(badge(other, 1)).toBeVisible();
	const request = other.getByRole("listitem").filter({ hasText: "sent you a friend request" });
	await expect(request).toContainText(`@${ana}`);
	await expect(request).toContainText("New");
	await check(other, "notifications");

	// Opening one marks it read.
	await request.getByRole("link").click();
	await expect(other).toHaveURL(`${web}/friends/requests`);
	await expect(badge(other, 0)).toBeVisible();
	await other.getByRole("button", { name: `Accept @${ana}` }).click();
	await expect(other.getByRole("heading", { name: "No requests" })).toBeVisible();

	// The badge asks again on its own after a minute, and when the window is looked at.
	await expect(badge(page, 0)).toBeVisible();
	await page.clock.fastForward("01:01");
	await expect(badge(page, 1)).toBeVisible();
	await goto(page, "/notifications");
	await page.getByRole("button", { name: "Mark all read" }).click();
	await expect(badge(page, 0)).toBeVisible();
	await expect(page.getByRole("listitem").filter({ hasText: "New" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Mark all read" })).toHaveCount(0);

	const film = await (await other.request.get(`${web}/api/catalog/titles/movie/900000101`)).json();
	await write(other, "put", `/api/tracking/${film.id}`, { status: "completed" });
	await write(other, "put", `/api/titles/${film.id}/review`, {
		body: "Good.",
		containsSpoilers: false,
	});
	await write(other, "post", "/api/lists", { name: "Ferry films" });

	// Reached from the profile.
	await goto(page, "/settings");
	await page.getByRole("link", { name: "Activity" }).click();
	await expect(page).toHaveURL(`${web}/activity`);
	const rows = page.getByRole("main").getByRole("list").first().getByRole("listitem");
	await expect(rows).toHaveCount(3);
	await expect(rows.filter({ hasText: `finished ${film.name}` })).toContainText(`@${ben}`);
	await expect(rows.filter({ hasText: `reviewed ${film.name}` })).toHaveCount(1);
	await expect(rows.filter({ hasText: "made the list Ferry films" })).toHaveCount(1);
	await check(page, "activity");

	await page.getByRole("navigation", { name: "Activity" }).getByRole("link", { name: "Me" }).click();
	await expect(page).toHaveURL(`${web}/activity?scope=me`);
	await expect(page.getByRole("heading", { name: "No activity yet" })).toBeVisible();

	// Looking at the window again is enough; no minute has to pass.
	await expect(badge(page, 0)).toBeVisible();
	const { user } = await (await page.request.get(`${web}/api/me`)).json();
	await write(other, "delete", `/api/friends/${user.id}`);
	await write(other, "post", "/api/friends/requests", { handle: ana });
	await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
	await expect(badge(page, 1)).toBeVisible();

	expect(errors).toEqual([]);
	await context.close();
});

test("S10.4 a visitor is sent to sign in", async ({ page }) => {
	for (const path of ["/notifications", "/activity"]) {
		await goto(page, path);
		// A first load on the dev server can outlast the 5 s default under a full run.
		await expect(page).toHaveURL(`${web}/login?redirect=${encodeURIComponent(path)}`, { timeout: 30_000 });
	}
});
