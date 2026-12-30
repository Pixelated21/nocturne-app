import { expect, test } from "@playwright/test";

import { api, check, goto, pageErrors } from "./helpers";

// A fresh made-up email each time, so what runs out is the address's allowance
// (10 sign-ins in 5 minutes) and no account's.
const attempt = () => ({ email: `s24-nobody-${Date.now()}-${Math.random()}@example.test`, password: "wrong-password-x" });

test("@live c07 sign-in is limited by address and a forged header does not help", async ({ page }) => {
	const errors = pageErrors(page);
	await goto(page, "/login");
	const signIn = (headers?: Record<string, string>) =>
		api(page, "POST", "/api/auth/sign-in/email", attempt(), headers);

	let refused = await signIn();
	let allowed = 0;
	while (refused.status === 401 && allowed < 11) {
		allowed++;
		refused = await signIn();
	}
	console.log(`429 after ${allowed} more sign-ins, retry-after ${refused.retryAfter}`);
	expect(refused.status).toBe(429);
	expect(allowed).toBeLessThanOrEqual(10);
	expect(Number(refused.retryAfter)).toBeGreaterThan(0);

	for (const name of ["x-forwarded-for", "x-real-ip", "x-nocturne-ip", "true-client-ip", "forwarded"]) {
		const value = name === "forwarded" ? "for=203.0.113.7" : "203.0.113.7";
		expect((await signIn({ [name]: value })).status, `forged ${name}`).toBe(429);
	}
	// Cloudflare itself refuses a visitor who claims this one.
	expect([403, 429]).toContain((await signIn({ "cf-connecting-ip": "203.0.113.7" })).status);

	await page.getByLabel("Email").fill(attempt().email);
	await page.getByLabel("Password").fill("wrong-password-x");
	await page.getByRole("button", { name: /Sign in/ }).click();
	await expect(page.getByText("Too many attempts.")).toBeVisible();
	await check(page, "c07-limited");
	expect(errors).toEqual([]);
});
