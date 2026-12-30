import { expect, test } from "@playwright/test";

import { account, check, forget, goto, pageErrors } from "./helpers";

// Real titles, invented files in the documented shapes. The last film is misspelled
// and AniList 999999999 is in no map, so both have to be picked by hand.
const letterboxd = [
	"Date,Name,Year,Letterboxd URI",
	"2026-01-03,Heat,1995,s24-1",
	"2026-01-10,Arrival,2016,s24-2",
	"2026-01-17,Moonlight,2016,s24-3",
	"2026-01-24,Paddingtn 2,2017,s24-4",
	"",
].join("\n");
const anilist = JSON.stringify({
	user: {},
	lists: [
		{ series_id: 16498, series_type: 0, status: 0, score: 80, progress: 4 },
		{ series_id: 999999999, series_type: 0, status: 0, score: 0, progress: 1 },
	],
});

test("@live c05 import from Letterboxd and from an AniList download", async ({ page }) => {
	const errors = pageErrors(page);
	const hosts: string[] = [];
	page.on("request", (request) => hosts.push(new URL(request.url()).hostname));
	await account(page);
	await forget(page, ["movie/949", "movie/329865", "movie/376867", "movie/346648", "tv/1429", "tv/30991"]);

	await goto(page, "/settings/import");
	// An earlier run may have left a job open, or finished one.
	const again = page.getByRole("link", { name: "Import a file" });
	const cancel = page.getByRole("button", { name: "Cancel import" });
	const input = page.getByLabel("Letterboxd ZIP or AniList JSON");
	await expect(again.or(cancel).or(input).first()).toBeVisible();
	if (await cancel.isVisible()) {
		await cancel.click();
		await page.getByRole("button", { name: "Cancel the import" }).click();
	}
	await expect(again.or(input).first()).toBeVisible();
	if (await again.isVisible()) await again.click();
	await input.setInputFiles({ name: "watched.csv", mimeType: "text/csv", buffer: Buffer.from(letterboxd) });
	await page.getByRole("button", { name: "Upload" }).click();
	await expect(page).toHaveURL(/\/settings\/import\/.+/);
	const lost = page.getByRole("listitem", { name: "Paddingtn 2 (2017)" });
	await expect(lost.getByText("Not found")).toBeVisible({ timeout: 60_000 });
	await check(page, "c05-review");
	await lost.getByLabel("Search for it").fill("Paddington 2");
	await lost.getByRole("button", { name: "Search", exact: true }).click();
	await lost.getByRole("button", { name: "Use Paddington 2, 2017" }).click();
	await expect(lost.getByText("Matched", { exact: true })).toBeVisible();
	// The real catalogue has two 2016 films called Arrival, so the reader chooses.
	const two = page.getByRole("listitem", { name: "Arrival (2016)" });
	await expect(two.getByText("Choose one")).toBeVisible();
	// S27 L7: the two choices never read the same.
	const choices = await two.getByRole("radio").evaluateAll((all) =>
		all.map((radio) => (radio.closest("label") ?? radio.parentElement)?.textContent),
	);
	expect(choices.length).toBeGreaterThan(1);
	expect(new Set(choices).size, choices.join(" | ")).toBe(choices.length);
	await two.getByRole("radio").first().click();
	await expect(two.getByText("Matched", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Skip Moonlight (2016)" }).click();
	await page.getByRole("button", { name: "Apply 3 titles" }).click();
	await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible();
	await expect(page.getByText("3 added, 0 updated, 0 left as they were. 1 not imported, of 4")).toBeVisible();
	await check(page, "c05-done");
	await page.getByRole("link", { name: "Open your library" }).click();
	for (const name of ["Heat", "Arrival", "Paddington 2"]) {
		await expect(page.getByRole("link", { name: new RegExp(name) }).first()).toBeVisible();
	}
	await expect(page.getByRole("main").getByText("Moonlight")).toHaveCount(0);

	// After a finished import the upload form is back, beside a link to the last one.
	await goto(page, "/settings/import");
	await expect(page.getByRole("link", { name: "See your last import" })).toBeVisible();
	await input.setInputFiles({ name: "gdpr_data.json", mimeType: "application/json", buffer: Buffer.from(anilist) });
	await page.getByRole("button", { name: "Upload" }).click();
	const unknown = page.getByRole("listitem", { name: "AniList entry (AniList 999999999)" });
	await expect(unknown.getByText("Not found")).toBeVisible({ timeout: 60_000 });
	await unknown.getByLabel("Search for it").fill("Cowboy Bebop");
	await unknown.getByRole("button", { name: "Search", exact: true }).click();
	await unknown.getByRole("button", { name: "Use Cowboy Bebop, 1998, series" }).click();
	await expect(page.getByRole("listitem", { name: "Cowboy Bebop, 1998 (AniList 999999999)" })).toBeVisible();
	await expect(page.getByRole("listitem", { name: /Attack on Titan.*AniList 16498/ })).toBeVisible();
	await check(page, "c05-anilist");
	await page.getByRole("button", { name: "Apply 2 titles" }).click();
	await expect(page.getByRole("heading", { name: "Import finished" })).toBeVisible();
	await goto(page, "/library?status=watching");
	await expect(page.getByRole("link", { name: /Attack on Titan/ }).first()).toBeVisible();
	await expect(page.getByRole("link", { name: /Cowboy Bebop/ }).first()).toBeVisible();
	expect(hosts.filter((host) => host.includes("anilist"))).toEqual([]);
	expect(errors).toEqual([]);
});
