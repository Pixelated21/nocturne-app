import { expect, type Page, test } from "@playwright/test";

import { account, api, check, forget, goto, ok, pageErrors } from "./helpers";

const region = (page: Page, name: string) => page.getByRole("region", { name });
const row = (page: Page, section: string, handle: string) =>
	region(page, section).getByRole("listitem").filter({ hasText: `@${handle}` });

test("@live c04 request, accept, friend activity, notifications, unfriend", async ({ page, browser }) => {
	const errors = pageErrors(page);
	const ana = await account(page);
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const other = await context.newPage();
	other.on("pageerror", (error) => errors.push(error.message));
	const ben = await account(other, "friend");
	const id = async (who: Page) => (await ok<{ user: { id: string } }>(who, "GET", "/api/me")).user.id;
	const benId = await id(other);
	await api(page, "DELETE", `/api/friends/${benId}`);
	await forget(other, ["movie/550"]);

	await goto(page, "/friends");
	await page.getByLabel("Find by handle").fill(ben.handle);
	await page.getByRole("button", { name: "Search", exact: true }).last().click();
	await row(page, "Search results", ben.handle).getByRole("button", { name: `Add @${ben.handle}` }).click();
	await expect(row(page, "Search results", ben.handle)).toContainText("You sent a request");

	await goto(other, "/notifications");
	const request = other.getByRole("listitem").filter({ hasText: `@${ana.handle}` }).first();
	await expect(request).toContainText("sent you a friend request");
	await expect(other.getByRole("link", { name: /^Notifications, [1-9]\d* unread/ })).toBeVisible();
	await check(other, "c04-notifications");
	await request.getByRole("link").click();
	await expect(other).toHaveURL(/\/friends\/requests$/);
	await other.getByRole("button", { name: `Accept @${ana.handle}` }).click();
	await expect(other.getByRole("heading", { name: "No requests" })).toBeVisible();

	await goto(page, "/friends");
	await expect(row(page, "Your friends", ben.handle)).toBeVisible();
	await check(page, "c04-friends");
	await goto(page, "/notifications");
	await expect(page.getByRole("listitem").filter({ hasText: `@${ben.handle}` }).first()).toContainText("accepted");
	await page.getByRole("button", { name: "Mark all read" }).click();
	await expect(page.getByRole("link", { name: "Notifications, 0 unread" })).toBeVisible();

	// The friend finishes a film and makes a list; both show in the feed.
	const film = await ok<{ id: string; name: string }>(other, "GET", "/api/catalog/titles/movie/550");
	await ok(other, "PUT", `/api/tracking/${film.id}`, { status: "completed" });
	await ok(other, "POST", "/api/lists", { name: "S24 friend list" });
	await goto(page, "/activity");
	const feed = page.getByRole("main").getByRole("listitem").filter({ hasText: `@${ben.handle}` });
	await expect(feed.filter({ hasText: `finished ${film.name}` })).toHaveCount(1);
	await expect(feed.filter({ hasText: "made the list S24 friend list" })).toHaveCount(1);
	await check(page, "c04-activity");

	await goto(page, `/u/${ben.handle}`);
	await expect(region(page, "Library")).toContainText("Completed");
	await check(page, "c04-profile");
	await page.getByRole("button", { name: `Unfriend @${ben.handle}` }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Unfriend" }).click();
	await expect(page.getByRole("button", { name: `Add @${ben.handle}` })).toBeVisible();
	await expect(region(page, "Library")).toHaveCount(0);
	await context.close();
	expect(errors).toEqual([]);
});
