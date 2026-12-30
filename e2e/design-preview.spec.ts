import { expect, test } from "@playwright/test";

import { ports, stack } from "./ports";

// Design preview: exists in development only, and holds the phone first-screen rule.
test("signed-in phone Home shows the next episode action without scrolling", async ({ page }, info) => {
	test.skip(stack, "the preview exists in the dev server only");
	test.skip(info.project.name !== "phone", "phone rule");
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`http://localhost:${ports.devWeb}/design/discover-demo`);
	const action = page.getByRole("button", { name: "Mark episode watched" }).first();
	const bar = page.getByRole("navigation", { name: "Sections" });
	await expect(action).toBeVisible();
	const [a, b] = [await action.boundingBox(), await bar.boundingBox()];
	expect((a?.y ?? 844) + (a?.height ?? 0)).toBeLessThan(b?.y ?? 0);
});

test("the production build has no design preview", async ({ page }) => {
	await page.goto(`http://localhost:${ports.builtWeb}/design/discover`);
	await expect(page.getByText("Red Meridian")).toHaveCount(0);
});
