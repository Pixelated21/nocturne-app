import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// S08 (c03: list and share), on the dev server with the sample catalogue.
const web = `http://localhost:${ports.devWeb}`;
const film = "/title/movie/900000101";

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

async function signUp(page: Page, who: string, address: string) {
	await page.setExtraHTTPHeaders({ "x-real-ip": address });
	await goto(page, "/signup");
	await page.getByLabel("Name").fill(who);
	await page.getByLabel("Email").fill(`s08-${who}-${Date.now().toString(36)}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);
}

const rows = (page: Page) => page.getByRole("list", { name: "Titles in this list" }).getByRole("listitem");
const names = (page: Page) => rows(page).getByRole("link").locator("span:first-child").allTextContents();

async function addFromTitle(page: Page, path: string, list: string) {
	await goto(page, path);
	await page.getByRole("button", { name: "Add to list" }).click();
	const item = page.getByRole("menuitemcheckbox", { name: list });
	await item.click();
	await expect(item).toHaveAttribute("aria-checked", "true");
	await page.keyboard.press("Escape");
}

test("S08.1-4 make a list, arrange it, share it, revoke it and delete it", async ({
	page,
	browser,
}) => {
	const phone = test.info().project.name === "phone";
	const tag = phone ? "p" : "d";
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	const who = `lia${tag}`;
	await signUp(page, who, phone ? "198.51.108.2" : "198.51.108.1");

	await goto(page, "/library");
	await page.getByRole("link", { name: "Your lists" }).click();
	await expect(page.getByRole("heading", { name: "No lists yet" })).toBeVisible();
	await check(page, "lists-empty");

	// S08.1 create and rename.
	await page.getByRole("button", { name: "New list" }).click();
	await page.getByLabel("Name").fill("Night shifts");
	await page.getByRole("button", { name: "Create list" }).click();
	await expect(page.getByRole("heading", { level: 2, name: "Night shifts" })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Nothing on this list" })).toBeVisible();
	const listUrl = page.url();
	await page.getByRole("button", { name: "Rename" }).click();
	await page.getByLabel("Name").fill("Ferry films");
	await page.getByLabel("Description").fill("For the crossing.");
	await page.getByRole("button", { name: "Save list" }).click();
	await expect(page.getByRole("heading", { level: 2, name: "Ferry films" })).toBeVisible();

	// Add from the title page. Twice is still once (S08.5).
	for (const n of [101, 102, 103]) {
		await addFromTitle(page, `/title/movie/900000${n}`, "Ferry films");
	}
	await page.goto(listUrl);
	await expect(rows(page)).toHaveCount(3);
	const [a, b, c] = (await names(page)) as [string, string, string];

	// Reorder by keyboard; focus follows the title.
	const down = page.getByRole("button", { name: `Move ${a} down` });
	await down.focus();
	await page.keyboard.press("Enter");
	await expect.poll(() => names(page)).toEqual([b, a, c]);
	await expect(down).toBeFocused();
	await page.keyboard.press("Enter");
	await expect.poll(() => names(page)).toEqual([b, c, a]);
	// At the end it is off and still holds focus, so the keyboard user is not lost.
	await expect(down).toBeDisabled();
	await expect(down).toBeFocused();
	await page.reload();
	await expect.poll(() => names(page)).toEqual([b, c, a]);

	// Reorder by drag.
	await page.waitForLoadState("networkidle");
	await rows(page).nth(2).dragTo(rows(page).nth(0));
	await expect.poll(() => names(page)).toEqual([a, b, c]);
	await page.reload();
	await expect.poll(() => names(page)).toEqual([a, b, c]);
	await page.waitForLoadState("networkidle");

	// S08.4 another tab removed a title: 409, and this screen shows what is there now.
	const other = await page.context().newPage();
	await other.goto(listUrl);
	await other.waitForLoadState("networkidle");
	await other.getByRole("button", { name: `Remove ${c}` }).click();
	await expect(rows(other)).toHaveCount(2);
	await other.close();
	const conflict = page.waitForResponse((r) => r.url().endsWith("/order"));
	await page.getByRole("button", { name: `Move ${b} up` }).click();
	expect((await conflict).status()).toBe(409);
	await expect(page.getByText("This list changed somewhere else")).toBeVisible();
	await expect.poll(() => names(page)).toEqual([a, b]);

	// S08.2 share; a signed-out visitor opens the link.
	await page.getByRole("button", { name: "Share", exact: true }).click();
	const link = page.getByRole("link", { name: /\/l\// });
	await expect(link).toBeVisible();
	const first = (await link.getAttribute("href")) as string;
	await check(page, "list");

	const context = await browser.newContext({ viewport: page.viewportSize() });
	const visitor = await context.newPage();
	visitor.on("pageerror", (error) => errors.push(error.message));
	expect((await goto(visitor, first))?.status()).toBe(200);
	await expect(visitor.getByRole("heading", { level: 1, name: "Ferry films" })).toBeVisible();
	// S08.3 noindex, and the owner is a handle only.
	await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
	await expect(visitor.getByText(/^A list by @/)).toBeVisible();
	const html = await visitor.content();
	expect(html).not.toContain("@example.test");
	await expect(visitor.getByRole("button", { name: /Rename|Delete|Remove|Move/ })).toHaveCount(0);
	await check(visitor, "shared-list");

	await page.getByRole("button", { name: "Sharing on" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Turn off link" }).click();
	await expect(link).toHaveCount(0);
	expect((await goto(visitor, first))?.status()).toBe(404);
	await expect(visitor.getByRole("heading", { name: "This page does not exist" })).toBeVisible();

	await page.getByRole("button", { name: "Share", exact: true }).click();
	await expect(link).toBeVisible();
	const second = (await link.getAttribute("href")) as string;
	expect(second).not.toBe(first);
	expect((await goto(visitor, second))?.status()).toBe(200);

	// Delete.
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	await check(page, "list-delete");
	await page.getByRole("alertdialog").getByRole("button", { name: "Delete list" }).click();
	await expect(page.getByRole("heading", { name: "No lists yet" })).toBeVisible();
	expect((await goto(visitor, second))?.status()).toBe(404);
	await context.close();
	expect(errors).toEqual([]);
});

test("S08 a new list from a title page, a failed load, and a visitor", async ({ page }) => {
	const phone = test.info().project.name === "phone";
	await goto(page, film);
	await page.getByRole("button", { name: "Add to list" }).click();
	await expect(page).toHaveURL(`${web}/login?redirect=%2Ftitle%2Fmovie%2F900000101`);

	await signUp(page, `mo${phone ? "p" : "d"}`, phone ? "198.51.108.4" : "198.51.108.3");
	await goto(page, film);
	await page.getByRole("button", { name: "Add to list" }).click();
	await page.getByRole("menuitem", { name: "New list" }).click();
	await page.getByLabel("Name").fill("Later");
	await page.getByRole("button", { name: "Create list" }).click();
	await expect(page.getByRole("heading", { level: 2, name: "Later" })).toBeVisible();
	await expect(rows(page)).toHaveCount(1);

	await page.route("**/api/lists/*", (route) =>
		route.fulfill({
			status: 500,
			json: { error: { code: "INTERNAL", message: "Something went wrong." } },
		}),
	);
	await page.reload();
	await expect(page.getByRole("heading", { name: "This list did not load" })).toBeVisible();
	await page.unroute("**/api/lists/*");
	await page.getByRole("button", { name: "Try again" }).click();
	await expect(rows(page)).toHaveCount(1);
});
