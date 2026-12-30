import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { ports } from "./ports";

const dev = `http://localhost:${ports.devWeb}`;

test("S02.1 sign up, onboarding, discover, reload stays signed in, sign out", async ({ page }) => {
	const phone = test.info().project.name === "phone";
	const run = `${Date.now().toString(36)}${phone ? "p" : "d"}`;
	// Its own address, so the sign-up limit of one project does not affect the other.
	await page.setExtraHTTPHeaders({ "x-real-ip": phone ? "198.51.100.2" : "198.51.100.1" });
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
	const shot = async (name: string) => {
		// Colour transitions (a button becoming enabled) would be measured half way.
		await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
		const results = await new AxeBuilder({ page }).analyze();
		const bad = results.violations.filter((v) => ["critical", "serious"].includes(v.impact ?? ""));
		expect(bad).toEqual([]);
		await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
	};

	await page.goto(`${dev}/signup`);
	await page.waitForLoadState("networkidle");
	await expect(page.getByText("There is no password recovery")).toBeVisible();
	await shot("signup");
	await page.getByLabel("Name").fill("Sam");
	await page.getByLabel("Email").fill(`${run}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();

	await expect(page).toHaveURL(`${dev}/onboarding`);
	await page.getByLabel("Handle").fill(`e_${run}`);
	await page.getByRole("checkbox", { name: "Anime" }).check();
	await page.getByRole("checkbox", { name: "Drama" }).check();
	await shot("onboarding");
	await page.getByRole("button", { name: "Save" }).click();

	await expect(page).toHaveURL(`${dev}/discover`);
	await expect(page.getByRole("heading", { name: "Trending films" })).toBeVisible();
	await page.reload();
	await expect(page.getByRole("heading", { name: "Trending films" })).toBeVisible();
	await shot("discover");
	expect(errors).toEqual([]);

	await page.goto(`${dev}/settings`);
	await page.waitForLoadState("networkidle");
	await page.getByRole("main").getByRole("button", { name: "Sign out", exact: true }).click();
	await expect(page).toHaveURL(`${dev}/login`);
	await page.goto(`${dev}/discover`);
	await expect(page).toHaveURL(`${dev}/login?redirect=%2Fdiscover`);

	await page.waitForLoadState("networkidle");
	await page.getByLabel("Email").fill(`${run}@example.test`);
	await page.getByLabel("Password").fill("not-the-password");
	await page.getByRole("button", { name: "Sign in" }).click();
	await expect(page.getByText("That email and password do not match.")).toBeVisible();
	await shot("login-wrong-password");
});
