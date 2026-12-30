import { expect, test as cleanup } from "@playwright/test";

import { accounts, api, goto, pageErrors, revive, save } from "./helpers";

cleanup("@live throwaway accounts delete themselves", async ({ browser }) => {
	cleanup.skip(process.env.KEEP === "1", "KEEP=1");
	// ONLY=desktop-main deletes one account, to renew it between runs.
	const chosen = Object.entries(accounts()).filter(([key]) => !process.env.ONLY || key === process.env.ONLY);
	for (const [key, account] of chosen) {
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await context.addCookies(account.cookies);
		const page = await context.newPage();
		const errors = pageErrors(page);
		await goto(page, "/privacy");
		const { cookies } = await revive(page, key, account);
		await goto(page, "/settings");
		const gone = page.getByRole("region", { name: "Delete account" });
		await gone.getByLabel("Password, to confirm it is you").fill(account.password);
		await gone.getByRole("button", { name: "Delete account" }).click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete for good" }).click();
		await expect(page).toHaveURL(/\/$/);
		// The old session is dead on the server, not just forgotten by the browser.
		await context.clearCookies();
		await context.addCookies(cookies);
		expect((await api(page, "GET", "/api/me")).status, `${key} is gone`).toBe(401);
		const rest = accounts();
		delete rest[key];
		save(rest);
		console.log("deleted", key);
		expect(errors).toEqual([]);
		await context.close();
	}
	if (!process.env.ONLY) expect(accounts()).toEqual({});
});
