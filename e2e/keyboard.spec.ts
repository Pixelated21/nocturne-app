import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// S20.2: the core journey, keyboard only, on the dev server with the sample catalogue.
const web = `http://localhost:${ports.devWeb}`;

async function goto(page: Page, path: string) {
	await page.goto(`${web}${path}`);
	await page.waitForLoadState("networkidle");
}

/** Tab until the control has focus, then check the focus can be seen. No pointer is used. */
async function tabTo(page: Page, target: Locator) {
	await expect(target).toBeVisible({ timeout: 30_000 });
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

async function press(page: Page, target: Locator, key = "Enter") {
	await tabTo(page, target);
	await page.keyboard.press(key);
}

async function type(page: Page, target: Locator, text: string) {
	await tabTo(page, target);
	await page.keyboard.type(text);
}

test("S20.2 demo, find, track, list, friend and party chat by keyboard alone", async ({ page }) => {
	test.setTimeout(180_000);
	// The dev server compiles a page on its first visit and may reload, so another visitor warms it.
	const warm = await page.context().browser()!.newPage({ extraHTTPHeaders: { "x-real-ip": "198.51.120.9" } });
	await goto(warm, "/");
	await warm.getByRole("button", { name: "Try the demo" }).click();
	await expect(warm).toHaveURL(`${web}/discover`, { timeout: 30_000 });
	// Every route the journey visits; a missing handle or party id still compiles its page.
	for (const path of [
		"/search?q=the",
		"/title/movie/900000103",
		"/settings",
		"/u/nobody",
		"/friends",
		"/friends/requests",
		"/parties",
		"/party/00000000-0000-0000-0000-000000000000",
	])
		await goto(warm, path);
	await warm.close();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.setExtraHTTPHeaders({ "x-real-ip": `198.51.120.${test.info().project.name === "phone" ? 2 : 1}` });
	const nav = (name: string) =>
		page.getByRole("navigation", { name: test.info().project.name === "phone" ? "Sections" : "Main" }).getByRole("link", { name });
	const searchLink = () =>
		test.info().project.name === "phone" ? nav("Search") : page.getByRole("banner").getByRole("link", { name: "Search" });

	await goto(page, "/");
	await press(page, page.getByRole("button", { name: "Try the demo" }));
	await expect(page).toHaveURL(`${web}/discover`, { timeout: 30_000 });

	// Find.
	await press(page, searchLink());
	await expect(page).toHaveURL(/\/search/);
	await type(page, page.getByRole("searchbox"), "the");
	await expect(page.getByRole("searchbox")).toHaveValue("the");
	await page.keyboard.press("Enter");
	const result = page.getByRole("main").locator('a[href^="/title/"]').first();
	await press(page, result);
	await expect(page).toHaveURL(/\/title\//);

	// Track: add it, or change the status the demo already gave it.
	const add = page.getByRole("main").getByRole("button", { name: "Want to watch" });
	const status = page.getByRole("main").getByRole("button", { name: /^(Want to watch|Watching|Completed|On hold|Dropped)$/ });
	await expect(status.first()).toBeEnabled({ timeout: 30_000 });
	// Untracked is a plain button; tracked has the same words and opens a menu.
	if ((await add.count()) && !(await add.first().getAttribute("aria-haspopup"))) {
		await press(page, add.first());
		await expect(status.first()).toHaveAttribute("aria-haspopup", "menu");
	}
	await press(page, status.first());
	await page.getByRole("menuitemradio", { name: "On hold" }).waitFor();
	await page.keyboard.press("End");
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("Enter");
	await expect(page.getByRole("main").getByRole("button", { name: "On hold" }).first()).toBeVisible();

	// List: tick the first list in the menu.
	await press(page, page.getByRole("button", { name: "Add to list" }));
	const item = page.getByRole("menuitemcheckbox").first();
	await expect(item).toBeVisible();
	const before = await item.getAttribute("aria-checked");
	await page.keyboard.press("Home");
	await page.keyboard.press("Enter");
	await expect(item).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
	await page.keyboard.press("Escape");

	// Friend: ask someone the demo does not know yet, or accept who is waiting.
	await press(page, test.info().project.name === "phone" ? nav("Profile") : page.getByRole("button", { name: "Your account" }));
	if (test.info().project.name !== "phone") {
		const profile = page.getByRole("menuitem", { name: "Profile" });
		await expect(profile).toBeVisible();
		await page.keyboard.press("Home");
		await expect(profile).toBeFocused();
		await page.keyboard.press("Enter");
	}
	await press(page, page.getByRole("main").getByRole("link", { name: "Friends" }));
	await press(page, page.getByRole("navigation", { name: "Friends" }).getByRole("link", { name: /Requests/ }));
	const accept = page.getByRole("button", { name: /^Accept @/ }).first();
	await press(page, accept);
	await expect(accept).toHaveCount(0);

	// Party chat.
	await press(page, nav("Parties"));
	await type(page, page.getByLabel("Name"), "Keys only");
	await press(page, page.getByRole("button", { name: "Create party" }));
	await expect(page.getByRole("heading", { level: 1, name: "Keys only" })).toBeVisible();
	await type(page, page.getByRole("textbox", { name: "Message" }), "No mouse here");
	await page.keyboard.press("Enter");
	await expect(page.getByRole("list", { name: "Messages" })).toContainText("No mouse here");
	// Contrast measured while the send button fades back in is not what anyone reads.
	await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect(violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
	expect(errors).toEqual([]);
});

// Scripts off stands for the moment before the page is live, which a fast keyboard user can hit.
test("S20.2 a search sent before the page is live keeps the query and type", async ({ browser }) => {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const page = await context.newPage();
	await page.goto(`http://localhost:${ports.builtWeb}/search?type=movie`);
	await page.getByRole("searchbox").fill("the");
	await page.getByRole("searchbox").press("Enter");
	await expect(page).toHaveURL(/\/search\?q=the&type=movie$/);
	await expect(page.getByRole("searchbox")).toHaveValue("the");
	await context.close();
});
