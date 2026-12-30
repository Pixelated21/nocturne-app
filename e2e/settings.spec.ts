import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// S19: account settings, on the dev server.
const web = `http://localhost:${ports.devWeb}`;
const password = "correct-horse-battery";
const next = "another-horse-battery";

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

const address = (n: number) => ({ "x-real-ip": `198.51.119.${test.info().project.name === "phone" ? n + 100 : n}` });
const unique = () => `${test.info().project.name.slice(0, 1)}${Date.now().toString(36).slice(-6)}`;

async function signUp(page: Page, handle: string) {
	await goto(page, "/signup");
	await page.getByLabel("Name").fill(handle);
	await page.getByLabel("Email").fill(`s19-${handle}@example.test`);
	await page.getByLabel("Password").fill(password);
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);
	const saved = await page.request.patch(`${web}/api/me/profile`, { data: { handle }, headers: { origin: web } });
	expect(saved.status()).toBe(200);
}

const region = (page: Page, name: string) => page.getByRole("region", { name });

test("S19 privacy, blocked people, sessions, password and deletion", async ({ page, browser }) => {
	// One long journey through the whole page, with two sign-ups.
	test.setTimeout(120_000);
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	const handle = `set_${unique()}`;
	const nuisance = `nui_${unique()}`;

	await page.setExtraHTTPHeaders(address(1));
	await signUp(page, handle);

	const second = await browser.newContext({ extraHTTPHeaders: address(2) });
	const other = await second.newPage();
	await signUp(other, nuisance);
	const id = ((await (await other.request.get(`${web}/api/me`)).json()) as { user: { id: string } }).user.id;
	expect((await page.request.put(`${web}/api/blocks/${id}`, { headers: { origin: web } })).status()).toBe(200);
	// The same account on another device.
	// Leave the app first: an open page redirects when its session goes, which aborts the next navigation.
	await other.goto("about:blank");
	await other.context().clearCookies();
	await goto(other, "/login");
	await other.getByLabel("Email").fill(`s19-${handle}@example.test`);
	await other.getByLabel("Password").fill(password);
	await other.getByRole("button", { name: "Sign in" }).click();
	await expect(other).toHaveURL(`${web}/discover`);

	await goto(page, "/settings");
	await expect(region(page, "Sessions").getByText("This browser")).toBeVisible();
	await expect(region(page, "Sessions").getByRole("listitem")).toHaveCount(2);
	await check(page, "account-settings");

	// Privacy holds across a reload.
	await page.getByRole("radio", { name: "Only me" }).check();
	await expect(region(page, "Privacy").getByText("hidden from everyone")).toBeVisible();
	await page.reload();
	await expect(page.getByRole("radio", { name: "Only me" })).toBeChecked();

	await page.getByRole("button", { name: `Unblock @${nuisance}` }).click();
	await expect(page.getByText("You have not blocked anyone.")).toBeVisible();

	// A wrong current password is refused at its field; the right one signs the other device out.
	const form = region(page, "Password");
	await form.getByLabel("Current password").fill("wrong-password-x");
	await form.getByLabel("New password").fill(next);
	await form.getByRole("button", { name: "Change password" }).click();
	await expect(form.getByText("That password is not right.")).toBeVisible();
	await check(page, "account-wrong-password");
	await form.getByLabel("Current password").fill(password);
	await form.getByRole("button", { name: "Change password" }).click();
	await expect(form.getByText("Password changed.")).toBeVisible();
	await expect(region(page, "Sessions").getByRole("listitem")).toHaveCount(1);
	await goto(other, "/settings");
	await expect(other).toHaveURL(`${web}/login?redirect=%2Fsettings`);

	// Sign that device in again and end its session from here.
	await other.getByLabel("Email").fill(`s19-${handle}@example.test`);
	await other.getByLabel("Password").fill(next);
	await other.getByRole("button", { name: "Sign in" }).click();
	// S27 L3: back to the page this device was turned away from.
	await expect(other).toHaveURL(`${web}/settings`);
	await page.reload();
	await region(page, "Sessions").getByRole("button", { name: /^Sign out / }).first().click();
	await expect(region(page, "Sessions").getByRole("listitem")).toHaveCount(1);
	await goto(other, "/settings");
	await expect(other).toHaveURL(`${web}/login?redirect=%2Fsettings`);
	await second.close();

	const gone = region(page, "Delete account");
	await gone.getByLabel("Password, to confirm it is you").fill("wrong-password-x");
	await gone.getByRole("button", { name: "Delete account" }).click();
	const dialog = page.getByRole("alertdialog");
	await expect(dialog.getByText("Delete your account?")).toBeVisible();
	await check(page, "account-delete");
	await dialog.getByRole("button", { name: "Delete for good" }).click();
	await expect(gone.getByText("That password is not right.")).toBeVisible();
	await gone.getByLabel("Password, to confirm it is you").fill(next);
	await gone.getByRole("button", { name: "Delete account" }).click();
	await dialog.getByRole("button", { name: "Delete for good" }).click();
	await expect(page).toHaveURL(`${web}/`);
	await goto(page, "/settings");
	await expect(page).toHaveURL(`${web}/login?redirect=%2Fsettings`);
	expect(errors).toEqual([]);
});

test("S19.4 the demo sees the controls disabled, each with a reason", async ({ page }) => {
	await page.setExtraHTTPHeaders(address(3));
	await goto(page, "/");
	await page.getByRole("button", { name: "Try the demo" }).click();
	await expect(page).toHaveURL(`${web}/discover`, { timeout: 30_000 });
	await goto(page, "/settings");

	await expect(page.getByText("Privacy cannot be changed in the demo.")).toBeVisible();
	await expect(page.getByRole("radio", { name: "Only me" })).toBeDisabled();
	await expect(page.getByText("A demo account has no password to change.")).toBeVisible();
	await expect(page.getByLabel("Current password")).toBeDisabled();
	await expect(page.getByRole("button", { name: "Change password" })).toBeDisabled();
	await expect(page.getByText("A demo lives in this browser only.")).toBeVisible();
	await expect(page.getByRole("button", { name: "Sign out other devices" })).toBeDisabled();
	await expect(page.getByRole("button", { name: "Edit your tastes" })).toBeDisabled();
	await expect(page.getByText("A demo is deleted by itself after a day.")).toBeVisible();
	await expect(region(page, "Delete account").getByRole("button", { name: "Delete account" })).toBeDisabled();
	await check(page, "demo-settings");
});
