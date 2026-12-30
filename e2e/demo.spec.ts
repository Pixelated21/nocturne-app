import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// c01 (S14): one click into a private sandbox; on the dev server with the sample catalogue.
const web = `http://localhost:${ports.devWeb}`;

async function goto(page: Page, path: string) {
	await page.goto(`${web}${path}`);
	await page.waitForLoadState("networkidle");
}

async function check(page: Page, name: string) {
	await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect(violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
	expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
	if (process.env.EVIDENCE) {
		await page.screenshot({
			path: `docs/design-system/evidence/rendered/contact-app-${name}-${test.info().project.name}.png`,
			fullPage: true,
			animations: "disabled",
		});
	}
}

const address = (n: number) => ({ "x-real-ip": `198.51.114.${test.info().project.name === "phone" ? n + 100 : n}` });

test("c01 S14.1 one click from the landing page to a populated discover", async ({ page, browser }) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));

	// The dev server compiles a page on its first visit, so another visitor warms it.
	const warm = await browser.newPage({ extraHTTPHeaders: address(1) });
	await goto(warm, "/");
	await warm.getByRole("button", { name: "Try the demo" }).click();
	await expect(warm.getByRole("heading", { name: "Continue watching" })).toBeVisible({ timeout: 30_000 });
	await warm.close();

	await page.setExtraHTTPHeaders(address(2));
	await goto(page, "/");
	await check(page, "landing");
	const started = Date.now();
	await page.getByRole("button", { name: "Try the demo" }).click();
	await expect(page).toHaveURL(`${web}/discover`);
	await expect(page.getByRole("heading", { name: "Continue watching" })).toBeVisible();
	await expect(page.getByRole("region", { name: "Trending films" }).getByRole("link").first()).toBeVisible();
	expect(Date.now() - started).toBeLessThan(3000);
	await expect(page.getByText("Demo account. Private and temporary.")).toBeVisible();
	await check(page, "demo-discover");

	await goto(page, "/settings");
	await expect(page.getByText("This demo is yours alone")).toBeVisible();

	await goto(page, "/settings/import");
	await expect(page.getByLabel("Letterboxd ZIP or AniList JSON")).toHaveCount(0);
	await check(page, "demo-import");
	await page.getByRole("button", { name: "Import the sample file" }).click();
	await page.getByRole("button", { name: "Apply 3 titles" }).click({ timeout: 15_000 });
	await expect(page.getByText("3 added, 0 updated")).toBeVisible();

	// R1 M1: the demo says why there is nobody else to see.
	await goto(page, "/parties");
	await expect(page.getByText("The demo does not list other visitors' parties.")).toBeVisible();
	await check(page, "demo-parties");

	// The banner's way out leads to sign-up.
	await page.getByRole("link", { name: "Sign up" }).first().click();
	await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();
	expect(errors).toEqual([]);
});

test("c01 S14 a signed-in account is asked before switching to the demo", async ({ page }) => {
	await page.setExtraHTTPHeaders(address(3));
	await goto(page, "/signup");
	await page.getByLabel("Name").fill("Imani");
	await page.getByLabel("Email").fill(`c01-${test.info().project.name}-${Date.now().toString(36)}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);

	await goto(page, "/");
	await page.getByRole("button", { name: "Try the demo" }).click();
	const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
	await expect(dialog.getByText("Switch to the demo?")).toBeVisible();
	await check(page, "demo-switch");
	await dialog.getByRole("button", { name: "Switch to the demo" }).click();
	await expect(page).toHaveURL(`${web}/discover`);
	await expect(page.getByText("Demo account. Private and temporary.")).toBeVisible();
});
