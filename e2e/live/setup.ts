import { expect, test as setup } from "@playwright/test";

// Also carries the teardown that deletes the accounts.
setup("@live the site is ready and serves the live catalogue", async ({ page }) => {
	await page.goto("/");
	const ready = await page.evaluate(async () => (await fetch("/api/ready")).json());
	console.log("live release", JSON.stringify(ready));
	expect(ready).toMatchObject({ ok: true, catalog: "live" });
});
