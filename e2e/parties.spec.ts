import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// S15 (c06: watch parties), on the dev server.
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

async function member(page: Page, handle: string, address: string) {
	await page.setExtraHTTPHeaders({ "x-real-ip": address });
	await goto(page, "/signup");
	await page.getByLabel("Name").fill(handle);
	await page.getByLabel("Email").fill(`s15-${handle}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);
	const saved = await page.request.patch(`${web}/api/me/profile`, { data: { handle }, headers: { origin: web } });
	expect(saved.status()).toBe(200);
}

test("S15 create, find, join by list, code and invitation, lock, remove and end", async ({ page, browser }) => {
	test.setTimeout(90_000);
	const phone = test.info().project.name === "phone";
	const tag = `${phone ? "p" : "d"}${Date.now().toString(36).slice(-6)}`;
	const [hana, gus] = [`hana_${tag}`, `gus_${tag}`];
	const errors: string[] = [];
	const context = await browser.newContext({ viewport: page.viewportSize() });
	const guest = await context.newPage();
	for (const each of [page, guest]) each.on("pageerror", (error) => errors.push(error.message));
	await member(page, hana, phone ? "198.51.111.2" : "198.51.111.1");
	await member(guest, gus, phone ? "198.51.111.4" : "198.51.111.3");

	// Friends first, so an invitation can be sent.
	await page.request.post(`${web}/api/friends/requests`, { data: { handle: gus }, headers: { origin: web } });
	await goto(guest, "/friends/requests");
	await guest.getByRole("button", { name: `Accept @${hana}` }).click();
	await expect(guest.getByRole("heading", { name: "No requests" })).toBeVisible();

	// The two screens of their own render on direct load (W1).
	await goto(page, "/parties/join");
	await expect(page.getByRole("heading", { level: 1, name: "Join a party" })).toBeVisible();
	await goto(page, "/parties/new");
	await expect(page.getByRole("heading", { level: 1, name: "Start a party" })).toBeVisible();
	const name = `Ferry ${tag}`;
	await page.getByLabel("Name").fill(name);
	await page.getByRole("button", { name: "Create party" }).click();
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	const room = page.url();

	// Public: found in the list and joined.
	await goto(guest, "/parties");
	await check(guest, "parties");
	await guest.getByRole("button", { name: `Join ${name}` }).click();
	await guest.getByRole("alertdialog").getByRole("button", { name: "Join" }).click();
	await expect(guest).toHaveURL(room);
	await expect(guest.getByRole("button", { name: "Leave" })).toBeVisible();
	await expect(guest.getByTestId("join-code")).toHaveCount(0);
	await check(guest, "party-guest");
	await expect(page.getByRole("region", { name: "In the party" })).toContainText(`@${gus}`);

	// S16.1 and S16.8: chat both ways, announced politely, without taking focus.
	const said = (who: Page) => who.getByRole("list", { name: "Messages" });
	await expect(said(guest)).toHaveAttribute("aria-live", "polite");
	const box = page.getByRole("textbox", { name: "Message" });
	const theirs = guest.getByRole("textbox", { name: "Message" });
	await theirs.focus();
	await box.fill("Ready when you are");
	await box.press("Enter");
	await expect(said(guest)).toContainText("Ready when you are");
	await expect(theirs).toBeFocused();
	await theirs.fill("Popcorn first");
	await guest.getByRole("button", { name: "Send" }).click();
	await expect(said(page)).toContainText("Popcorn first");
	await expect(said(page)).toContainText(`@${gus} joined.`);
	await check(guest, "party-chat");

	// Private, then the guest leaves and the party is gone from their list.
	const settings = page.getByRole("form", { name: "Party settings" });
	await settings.getByLabel("Private, join by code").check();
	await settings.getByRole("button", { name: "Save" }).click();
	await expect(page.getByText(/^Private/)).toBeVisible();
	await guest.getByRole("button", { name: "Leave" }).click();
	await guest.getByRole("alertdialog").getByRole("button", { name: "Leave" }).click();
	await expect(guest).toHaveURL(`${web}/parties`);
	await expect(guest.getByText(name)).toHaveCount(0);
	await goto(guest, new URL(room).pathname);
	await expect(guest.getByRole("heading", { name: "This party is not open to you" })).toBeVisible();

	// Locked says so; unlocked, the code lets them in.
	const code = (await page.getByTestId("join-code").textContent()) ?? "";
	await page.getByRole("button", { name: "Lock" }).click();
	await expect(page.getByRole("button", { name: "Unlock" })).toBeVisible();
	await goto(guest, "/parties/join");
	await guest.getByLabel("Join code").fill(code.toLowerCase());
	await guest.getByRole("button", { name: "Join", exact: true }).click();
	await expect(guest.getByRole("alert")).toHaveText("The host has locked this party.");
	await page.getByRole("button", { name: "Unlock" }).click();
	await expect(page.getByRole("button", { name: "Lock" })).toBeVisible();
	await guest.getByRole("button", { name: "Join", exact: true }).click();
	await expect(guest).toHaveURL(room);
	await guest.getByRole("button", { name: "Leave" }).click();
	await guest.getByRole("alertdialog").getByRole("button", { name: "Leave" }).click();

	// An invitation opens the private party without the code.
	await page.getByRole("button", { name: `Invite @${gus}` }).click();
	await expect(page.getByRole("button", { name: `Invited @${gus}` })).toBeDisabled();
	await check(page, "party-host");
	await goto(guest, "/notifications");
	await guest.getByRole("link", { name: new RegExp(`invited you to the party ${name}`) }).click();
	await expect(guest).toHaveURL(room);
	await guest.getByRole("button", { name: "Join party" }).click();
	await expect(guest.getByRole("button", { name: "Leave" })).toBeVisible();

	// Removed: they cannot come back. Then the party ends.
	await page.getByRole("button", { name: `Remove @${gus}` }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
	await expect(guest.getByText("You were removed from this party")).toBeVisible();
	await expect(said(page)).toContainText(`@${gus} was removed.`);
	await page.getByRole("button", { name: "End party" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "End party" }).click();
	await expect(page.getByText("This party has ended")).toBeVisible();

	// S27 L5: a message refused for speed stays, and can be sent again.
	await goto(page, "/parties/new");
	const second = `Harbour ${tag}`;
	await page.getByLabel("Name").fill(second);
	await page.getByRole("button", { name: "Create party" }).click();
	await expect(page.getByRole("heading", { level: 1, name: second })).toBeVisible();
	await expect(page.getByRole("button", { name: "Voice off" })).toBeEnabled();
	const input = page.getByRole("textbox", { name: "Message" });
	for (let i = 1; i <= 8; i += 1) {
		await input.fill(`quick ${i}`);
		await input.press("Enter");
	}
	const kept = page.getByRole("list", { name: "Not sent" });
	await expect(kept.getByRole("listitem")).toHaveCount(3);
	await expect(kept).toContainText("quick 8");
	// The server allows five messages in five seconds.
	await page.waitForTimeout(5000);
	await kept.getByRole("button", { name: "Send again: quick 8" }).click();
	await expect(said(page)).toContainText("quick 8");
	await expect(kept.getByRole("listitem")).toHaveCount(2);

	// S27 L12: a public party that ends while its door is open does not talk about codes.
	await goto(guest, new URL(page.url()).pathname);
	await expect(guest.getByRole("button", { name: "Join party" })).toBeVisible();
	await page.getByRole("button", { name: "End party" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "End party" }).click();
	await expect(page.getByText("This party has ended")).toBeVisible();
	// The door asks again every few seconds.
	await expect(guest.getByRole("heading", { name: "This party is no longer open" })).toBeVisible({ timeout: 20_000 });
	await expect(guest.getByText(/private party needs its code/)).toHaveCount(0);

	expect(errors).toEqual([]);
	await context.close();
});
