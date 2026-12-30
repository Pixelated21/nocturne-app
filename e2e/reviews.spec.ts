import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// S07 (c03: rate and review), on the dev server with the sample catalogue.
const web = `http://localhost:${ports.devWeb}`;
const title = "/title/movie/900000101";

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

async function signUp(page: Page, who: string, address: string) {
	await page.setExtraHTTPHeaders({ "x-real-ip": address });
	await goto(page, "/signup");
	await page.getByLabel("Name").fill(who);
	await page.getByLabel("Email").fill(`s07-${who}-${Date.now().toString(36)}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);
}

test("S07 write, rate, edit, cover spoilers and delete a review", async ({ page, browser }) => {
	const phone = test.info().project.name === "phone";
	const tag = phone ? "p" : "d";
	const errors: string[] = [];
	const dialogs: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("dialog", (dialog) => void dialog.dismiss().then(() => dialogs.push(dialog.message())));
	await signUp(page, `ana${tag}`, phone ? "198.51.107.2" : "198.51.107.1");

	await goto(page, title);
	const reviews = page.getByRole("region", { name: "Reviews" });
	await reviews.getByRole("button", { name: "Write a review" }).click();
	const hostile = `<script>alert(1)</script> <b>not bold</b> ${tag}\n${"long".repeat(40)}`;
	const box = reviews.getByRole("textbox", { name: "Your review" });
	await expect(box).toBeFocused();
	await box.fill(hostile);
	const spoilers = reviews.getByRole("checkbox", { name: "Contains spoilers" });
	const size = await spoilers.boundingBox();
	expect(Math.min(size?.width ?? 0, size?.height ?? 0)).toBeGreaterThanOrEqual(24);
	// The words are part of the control.
	await reviews.getByText("Contains spoilers", { exact: true }).click();
	await expect(spoilers).toBeChecked();

	// A failed save keeps what was typed and says why.
	await page.route("**/api/titles/*/review", (route) =>
		route.fulfill({
			status: 500,
			json: { error: { code: "INTERNAL", message: "Something went wrong." } },
		}),
	);
	await reviews.getByRole("button", { name: "Post review" }).click();
	await expect(reviews.getByRole("alert")).toHaveText("Something went wrong.");
	await expect(box).toHaveValue(hostile);
	// The server failed; the text itself is not marked as wrong.
	await expect(box).not.toHaveAttribute("aria-invalid", "true");
	await expect(reviews.getByText("No reviews yet.")).toHaveCount(0);
	await check(page, "review-failed");
	await page.unroute("**/api/titles/*/review");

	await reviews.getByRole("button", { name: "Post review" }).click();
	const mine = reviews.getByRole("article").filter({ hasText: "Your review" });
	await expect(mine).toContainText("<script>alert(1)</script> <b>not bold</b>");
	await expect(mine.locator("b, script")).toHaveCount(0);

	// S07.2: the number on the review follows the library rating.
	await page.getByRole("radio", { name: "6" }).click();
	await expect(mine.getByText("6/10")).toBeVisible();
	await page.getByRole("radio", { name: "9" }).click();
	await expect(mine.getByText("9/10")).toBeVisible();
	await check(page, "review-mine");

	// Another reader has the spoiler covered and cannot change it.
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const reader = await context.newPage();
	reader.on("pageerror", (error) => errors.push(error.message));
	await signUp(reader, `ben${tag}`, phone ? "198.51.107.4" : "198.51.107.3");
	await goto(reader, title);
	const theirs = reader
		.getByRole("region", { name: "Reviews" })
		.getByRole("article")
		.filter({ hasText: `@` })
		.filter({ has: reader.getByRole("button", { name: /^Show spoilers/ }) })
		.first();
	await expect(theirs).toBeVisible();
	await expect(theirs).not.toContainText("not bold");
	await expect(theirs.getByRole("button", { name: /Edit|Delete/ })).toHaveCount(0);
	await check(reader, "review-covered");
	await theirs.getByRole("button", { name: /^Show spoilers/ }).click();
	await expect(reader.getByText("<b>not bold</b>").first()).toBeVisible();
	await context.close();

	await mine.getByRole("button", { name: "Edit review" }).click();
	await box.fill(`Changed my mind ${tag}.`);
	await reviews.getByRole("button", { name: "Save changes" }).click();
	await expect(mine).toContainText(`Changed my mind ${tag}.`);
	await expect(mine).toContainText("edited");

	await mine.getByRole("button", { name: "Delete review" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
	await expect(reviews.getByRole("button", { name: "Write a review" })).toBeVisible();
	await expect(reviews.getByText(`Changed my mind ${tag}.`)).toHaveCount(0);
	expect(dialogs).toEqual([]);
	expect(errors).toEqual([]);
});

test("S07 reviews page, load failure, and a visitor is asked to sign in", async ({ page }) => {
	// Page shapes the sample accounts cannot cheaply produce are served to the browser.
	const review = (id: string) => ({
		id,
		handle: `reader_${id}`,
		rating: null,
		body: `Review number ${id}.`,
		containsSpoilers: false,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
	});
	let fail = true;
	await page.route("**/api/titles/*/reviews*", (route) => {
		if (fail) {
			return route.fulfill({
				status: 500,
				json: { error: { code: "INTERNAL", message: "Something went wrong." } },
			});
		}
		const second = route.request().url().includes("cursor=");
		return route.fulfill({
			json: {
				mine: null,
				items: [review(second ? "two" : "one")],
				nextCursor: second ? null : "1_one",
			},
		});
	});
	await goto(page, title);
	const reviews = page.getByRole("region", { name: "Reviews" });
	await expect(reviews.getByRole("heading", { name: "Reviews did not load" })).toBeVisible();
	fail = false;
	await reviews.getByRole("button", { name: "Try again" }).click();
	await reviews.getByRole("button", { name: "Show more reviews" }).click();
	await expect(reviews.getByRole("article")).toHaveCount(2);
	await expect(reviews.getByRole("button", { name: "Show more reviews" })).toHaveCount(0);
	await reviews.getByRole("button", { name: "Write a review" }).click();
	await expect(page).toHaveURL(`${web}/login?redirect=%2Ftitle%2Fmovie%2F900000101`);
});
