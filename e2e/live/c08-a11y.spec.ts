import { expect, type Locator, type Page, test } from "@playwright/test";

import { account, check, goto, ok, pageErrors, width } from "./helpers";

const open = [
	"/",
	"/login",
	"/signup",
	"/movies",
	"/series",
	"/anime",
	"/search?q=the",
	"/title/tv/1396",
	"/title/movie/550",
	"/title/tv/1396/season/1",
	"/credits",
	"/privacy",
	"/no-such-page",
];
const signedIn = [
	"/onboarding",
	"/discover",
	"/library",
	"/lists",
	"/friends",
	"/friends/requests",
	"/activity",
	"/activity?scope=me",
	"/notifications",
	"/settings",
	"/settings/import",
	"/parties",
	"/parties/new",
	"/parties/join",
];

async function sweep(page: Page, path: string, who: string) {
	await goto(page, path);
	await expect.soft(page.getByRole("heading", { level: 1 }), `${who} ${path}: one h1`).toHaveCount(1);
	await check(page, `c08-${who}${path.replace(/[^a-z0-9]+/gi, "-")}`);
}

/** Tab until the control has focus, and check that the focus can be seen. */
async function tabTo(page: Page, target: Locator) {
	await expect(target).toBeVisible();
	await expect(target).toBeEnabled();
	for (let i = 0; i < 120; i++) {
		if (await target.evaluate((el) => el === document.activeElement)) {
			const seen = await target.evaluate((el) => {
				const style = getComputedStyle(el);
				return style.outlineStyle !== "none" || style.boxShadow !== "none";
			});
			expect(seen, "focus is visible").toBe(true);
			return;
		}
		await page.keyboard.press("Tab");
	}
	throw new Error(`Tab never reached ${target}`);
}

test("@live c08 every route has no axe violation and fits the screen", async ({ page, browser }) => {
	test.setTimeout(600_000);
	const errors = pageErrors(page);
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const visitor = await context.newPage();
	visitor.on("pageerror", (error) => errors.push(error.message));
	for (const path of open) await sweep(visitor, path, "visitor");

	const me = await account(page);
	const list = await ok<{ id: string }>(page, "POST", "/api/lists", { name: "S24 sweep" });
	const film = await ok<{ id: string }>(page, "GET", "/api/catalog/titles/movie/550");
	await ok(page, "PUT", `/api/lists/${list.id}/items/${film.id}`);
	const { shareToken } = await ok<{ shareToken: string }>(page, "POST", `/api/lists/${list.id}/share`);
	// Private: nobody else on the live site sees it.
	const party = await ok<{ id: string }>(page, "POST", "/api/parties", {
		name: "S24 sweep",
		visibility: "private",
		maxSize: 2,
	});
	await goto(page, "/settings/import");
	const job = new URL(page.url()).pathname;
	const owned = [`/lists/${list.id}`, `/l/${shareToken}`, `/u/${me.handle}`, `/party/${party.id}`];
	if (job !== "/settings/import") owned.push(job);
	for (const path of [...signedIn, ...owned]) await sweep(page, path, "member");
	await ok(page, "POST", `/api/parties/${party.id}/end`);
	await ok(page, "DELETE", `/api/lists/${list.id}`);
	await context.close();
	expect(errors).toEqual([]);
});

test("@live c08 empty and error states say what to do", async ({ page }) => {
	const errors = pageErrors(page);
	await goto(page, "/search?q=qzxv-no-such-title-98431");
	await expect(page.getByRole("heading", { name: "Nothing found" })).toBeVisible();
	await check(page, "c08-empty-search");

	expect((await goto(page, "/title/movie/999999999"))?.status()).toBe(404);
	await expect(page.getByRole("heading", { name: "This page does not exist" })).toBeVisible();

	await goto(page, "/privacy");
	await page.route("**/api/catalog/**", (route) => route.abort("internetdisconnected"));
	await page.evaluate(() => {
		history.pushState({}, "", "/movies");
		dispatchEvent(new PopStateEvent("popstate", { state: {} }));
	});
	await expect(page.getByRole("button", { name: /^Try again/ })).toBeVisible();
	await check(page, "c08-offline");
	await page.unroute("**/api/catalog/**");
	await page.getByRole("button", { name: /^Try again/ }).click();
	await expect(page.getByRole("main").locator('a[href^="/title/"]').first()).toBeVisible();
	expect(errors).toEqual([]);
});

test("@live c08 sign in, search, open, track and remove by keyboard alone", async ({ page }) => {
	const errors = pageErrors(page);
	const me = await account(page);
	const film = await ok<{ id: string }>(page, "GET", "/api/catalog/titles/movie/550");
	const before = await page.evaluate(async (id) => (await fetch(`/api/tracking/${id}`, { method: "DELETE" })).status, film.id);
	expect([200, 404]).toContain(before);
	await page.context().clearCookies();

	await goto(page, "/login");
	await tabTo(page, page.getByLabel("Email"));
	await page.keyboard.type(me.email);
	await tabTo(page, page.getByLabel("Password"));
	await page.keyboard.type(me.password);
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/discover$/);

	const search =
		width() === "phone"
			? page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Search" })
			: page.getByRole("banner").getByRole("link", { name: "Search" });
	await tabTo(page, search);
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/search/);
	await tabTo(page, page.getByRole("searchbox"));
	await page.keyboard.type("Fight Club");
	await page.keyboard.press("Enter");
	const result = page.getByRole("main").locator('a[href="/title/movie/550"]').first();
	await expect(result).toBeVisible();
	await tabTo(page, result);
	await page.keyboard.press("Enter");
	await expect(page.getByRole("heading", { level: 1, name: "Fight Club" })).toBeVisible();
	const add = page.getByRole("main").getByRole("button", { name: "Want to watch" });
	await tabTo(page, add);
	await page.keyboard.press("Enter");
	const remove = page.getByRole("button", { name: "Remove from library" });
	await tabTo(page, remove);
	await page.keyboard.press("Enter");
	await tabTo(page, page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }));
	await page.keyboard.press("Enter");
	await expect(remove).toHaveCount(0);
	expect(errors).toEqual([]);
});
