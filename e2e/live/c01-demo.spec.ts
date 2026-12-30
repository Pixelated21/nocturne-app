import { expect, test } from "@playwright/test";

import { account, check, goto, pageErrors, posters } from "./helpers";

// Two demos a width: the site allows five an hour per address.
test("@live c01 one click to a populated demo; a signed-in account is asked first", async ({ page, browser }) => {
	const errors = pageErrors(page);
	await goto(page, "/");
	await check(page, "c01-landing");
	const started = Date.now();
	await page.getByRole("button", { name: "Try the demo" }).click();
	await expect(page).toHaveURL(/\/discover$/);
	await expect(page.getByRole("heading", { name: "Continue watching" })).toBeVisible();
	await expect(page.getByRole("region", { name: "Trending films" }).getByRole("link").first()).toBeVisible();
	const took = Date.now() - started;
	console.log(`demo ready in ${took} ms`);
	expect.soft(took, "demo ready, ms").toBeLessThan(3000);
	await expect(page.getByText("Demo account. Private and temporary.")).toBeVisible();
	await posters(page, "demo discover");
	await check(page, "c01-demo-discover");

	await goto(page, "/settings");
	await expect(page.getByText("This demo is yours alone")).toBeVisible();

	await goto(page, "/settings/import");
	await expect(page.getByLabel("Letterboxd ZIP or AniList JSON")).toHaveCount(0);
	await page.getByRole("button", { name: "Import the sample file" }).click();
	// Soft, so the rest of the journey is still checked. Release 7a04f61 matches only one
	// of the three: the real catalogue has near-namesakes of two sample films (S24).
	const apply = page.getByRole("button", { name: /^Apply \d+ titles?$/ });
	await expect(apply).toBeVisible({ timeout: 30_000 });
	await expect.soft(apply, "the demo's sample file matches three films by itself").toHaveText("Apply 3 titles");
	await apply.click();
	await expect(page.getByText(/\d added, 0 updated/)).toBeVisible();

	await goto(page, "/parties");
	await expect(page.getByText("The demo does not list other visitors' parties.")).toBeVisible();
	await check(page, "c01-demo-parties");
	await page.getByRole("link", { name: "Sign up" }).first().click();
	await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();

	const context = await browser.newContext({ viewport: page.viewportSize() });
	const member = await context.newPage();
	member.on("pageerror", (error) => errors.push(error.message));
	await account(member);
	await goto(member, "/");
	await member.getByRole("button", { name: "Try the demo" }).click();
	const dialog = member.getByRole("alertdialog").or(member.getByRole("dialog"));
	await expect(dialog.getByText("Switch to the demo?")).toBeVisible();
	await check(member, "c01-demo-switch");
	// DEMO_DIALOG_ONLY=1 stops at the question, for when the hour's five demos are spent.
	if (process.env.DEMO_DIALOG_ONLY !== "1") {
		await dialog.getByRole("button", { name: "Switch to the demo" }).click();
		await expect(member).toHaveURL(/\/discover$/);
		await expect(member.getByText("Demo account. Private and temporary.")).toBeVisible();
	}
	await context.close();
	expect(errors).toEqual([]);
});
