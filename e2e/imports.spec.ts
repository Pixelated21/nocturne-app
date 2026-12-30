import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { sampleLetterboxd } from "../apps/server/src/modules/imports/sample";
import { ports } from "./ports";

// c05 (S12): upload, fix a match, apply, library; on the dev server with the sample catalogue.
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

test("c05 S12.6 upload, fix one match, apply, and find it in the library", async ({ page }) => {
	const phone = test.info().project.name === "phone";
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.setExtraHTTPHeaders({ "x-real-ip": phone ? "198.51.112.2" : "198.51.112.1" });
	await goto(page, "/signup");
	await page.getByLabel("Name").fill("Imani");
	await page.getByLabel("Email").fill(`c05-${test.info().project.name}-${Date.now().toString(36)}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);

	// Direct load: a screen that once could not be reached.
	await goto(page, "/settings/import");
	await check(page, "import-upload");
	await page.getByLabel("Letterboxd ZIP or AniList JSON").setInputFiles({
		name: "watched.csv",
		mimeType: "text/csv",
		buffer: Buffer.from(sampleLetterboxd),
	});
	await page.getByRole("button", { name: "Upload" }).click();
	await expect(page).toHaveURL(/\/settings\/import\/.+/);
	const job = page.url();
	await expect(page.getByRole("button", { name: "Apply 3 titles" })).toBeVisible({ timeout: 15_000 });

	// S12.5 leaving and returning shows the same job.
	await goto(page, "/library");
	await goto(page, "/settings");
	await page.getByRole("link", { name: "Import" }).click();
	await expect(page).toHaveURL(job);
	await expect(page.getByRole("button", { name: "Apply 3 titles" })).toBeVisible();
	await goto(page, job.slice(web.length));

	const row = page.getByRole("listitem", { name: "The Ninth Flor (2025)" });
	await expect(row.getByText("Not found")).toBeVisible();
	await check(page, "import-review");
	await row.getByLabel("Search for it").fill("Ninth Floor");
	await row.getByRole("button", { name: "Search", exact: true }).click();
	await row.getByRole("button", { name: "Use The Ninth Floor, 2025" }).click();
	await expect(row.getByText("Matched", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Skip Night Freight (2024)" }).click();
	await expect(page.getByRole("link", { name: /Skipped\s*1/ })).toBeVisible();

	// S12.2 nothing yet.
	await goto(page, "/library?status=completed");
	await expect(page.getByText("Red Meridian")).toHaveCount(0);

	await goto(page, job.slice(web.length));
	await page.getByRole("button", { name: "Apply 3 titles" }).click();
	await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible();
	await expect(page.getByText("3 added, 0 updated, 0 left as they were. 1 not imported, of 4")).toBeVisible();
	await check(page, "import-done");
	await page.getByRole("link", { name: "Import a file" }).click();
	await expect(page.getByLabel("Letterboxd ZIP or AniList JSON")).toBeVisible();
	await page.getByRole("link", { name: "See your last import" }).click();

	await page.getByRole("link", { name: "Open your library" }).click();
	for (const name of ["Red Meridian", "Salt Water", "The Ninth Floor"]) {
		await expect(page.getByRole("link", { name: new RegExp(name) }).first()).toBeVisible();
	}
	await expect(page.getByText("Night Freight")).toHaveCount(0);
	expect(errors).toEqual([]);
});

// S13: an invented file in the documented shape. No real AniList download has been checked.
const anilist = JSON.stringify({
	user: {},
	lists: [
		{ series_id: 15125, series_type: 0, status: 0, score: 80, progress: 4 },
		{ series_id: 30002, series_type: 1, status: 2, score: 90, progress: 10 },
	],
});

test("c05 S13.2 an AniList entry that is not found keeps its link and is picked by hand", async ({ page }) => {
	const phone = test.info().project.name === "phone";
	const errors: string[] = [];
	const hosts: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("request", (request) => hosts.push(new URL(request.url()).hostname));
	await page.setExtraHTTPHeaders({ "x-real-ip": phone ? "198.51.113.2" : "198.51.113.1" });
	await goto(page, "/signup");
	await page.getByLabel("Name").fill("Imani");
	await page.getByLabel("Email").fill(`c05a-${test.info().project.name}-${Date.now().toString(36)}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);

	await goto(page, "/settings/import");
	const input = page.getByLabel("Letterboxd ZIP or AniList JSON");
	const file = (text: string) => ({ name: "gdpr_data.json", mimeType: "application/json", buffer: Buffer.from(text) });
	await input.setInputFiles(file('{"anime":[]}'));
	await page.getByRole("button", { name: "Upload" }).click();
	await expect(page.getByRole("alert")).toContainText("it has no lists");
	await input.setInputFiles(file(anilist));
	await page.getByRole("button", { name: "Upload" }).click();

	const row = page.getByRole("listitem", { name: "AniList entry (AniList 15125)" });
	await expect(row.getByText("Not found")).toBeVisible({ timeout: 15_000 });
	await expect(row.getByRole("link", { name: "Open AniList entry 15125" })).toHaveAttribute(
		"href",
		"https://anilist.co/anime/15125",
	);
	await expect(page.getByText("1 manga skipped.")).toBeVisible();
	await row.getByLabel("Search for it").fill("Paper Moon Radio");
	await row.getByRole("button", { name: "Search", exact: true }).click();
	await row.getByRole("button", { name: "Use Paper Moon Radio, 2024, series" }).click();
	const matched = page.getByRole("listitem", { name: "Paper Moon Radio, 2024 (AniList 15125)" });
	await expect(matched.getByText("the season of this entry is unknown")).toBeVisible();
	await check(page, "import-anilist");
	await page.getByRole("button", { name: "Apply 1 title" }).click();
	await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible();
	await goto(page, "/library?status=watching");
	await expect(page.getByRole("link", { name: /Paper Moon Radio/ }).first()).toBeVisible();
	expect(hosts.filter((host) => host.includes("anilist"))).toEqual([]);
	expect(errors).toEqual([]);
});
