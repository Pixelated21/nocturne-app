/**
 * Shared by the `@live` specs. API calls are made by the page itself, so they use
 * the browser's cookies, origin and name resolution, as a visitor's would.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

export type Width = "desktop" | "phone";
export type Role = "main" | "friend";
export type Account = {
	email: string;
	password: string;
	handle: string;
	cookies: Parameters<ReturnType<Page["context"]>["addCookies"]>[0];
};

/** Outside test-results, which Playwright empties on every run. Ignored by git. */
export const stateFile = "tmp/live/accounts.json";

export function accounts(): Record<string, Account> {
	try {
		return JSON.parse(readFileSync(stateFile, "utf8")) as Record<string, Account>;
	} catch {
		return {};
	}
}

export function save(all: Record<string, Account>) {
	mkdirSync("tmp/live", { recursive: true });
	writeFileSync(stateFile, JSON.stringify(all, null, 2), { mode: 0o600 });
}

export const width = (): Width => (test.info().project.name.endsWith("phone") ? "phone" : "desktop");

export async function goto(page: Page, path: string) {
	const response = await page.goto(path);
	await page.waitForLoadState("networkidle");
	return response;
}

export async function api<T = Record<string, unknown>>(
	page: Page,
	method: string,
	path: string,
	body?: unknown,
	headers: Record<string, string> = {},
): Promise<{ status: number; retryAfter: string | null; json: T }> {
	return page.evaluate(
		async ([method, path, body, headers]) => {
			const response = await fetch(path as string, {
				method: method as string,
				headers: { ...(body ? { "content-type": "application/json" } : {}), ...(headers as object) },
				body: body ? JSON.stringify(body) : undefined,
			});
			return {
				status: response.status,
				retryAfter: response.headers.get("retry-after"),
				json: await response.json().catch(() => null),
			};
		},
		[method, path, body, headers] as const,
	) as Promise<{ status: number; retryAfter: string | null; json: T }>;
}

export async function ok<T = Record<string, unknown>>(page: Page, method: string, path: string, body?: unknown) {
	const result = await api<T>(page, method, path, body);
	expect(result.status, `${method} ${path}`).toBe(200);
	return result.json;
}

/**
 * Signs this page in as the width's throwaway account, signing it up through the
 * form the first time. At most four sign-ups a run, under the limit of five.
 */
export async function account(page: Page, role: Role = "main"): Promise<Account> {
	const key = `${width()}-${role}`;
	const all = accounts();
	const known = all[key];
	if (known) {
		await page.context().addCookies(known.cookies);
		await goto(page, "/privacy");
		return revive(page, key, known);
	}
	const handle = `s24_${role[0]}${width()[0]}${Date.now().toString(36).slice(-7)}`;
	const made: Account = {
		email: `${handle}@example.test`,
		password: randomBytes(18).toString("base64url"),
		handle,
		cookies: [],
	};
	await goto(page, "/signup");
	await expect(page.getByText("There is no password recovery")).toBeVisible();
	await page.getByLabel("Name").fill("S24 test");
	await page.getByLabel("Email").fill(made.email);
	await page.getByLabel("Password").fill(made.password);
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(/\/onboarding$/);
	// Recorded at once, so that cleanup can delete it whatever happens next.
	made.cookies = await page.context().cookies();
	save({ ...accounts(), [key]: made });
	await page.getByLabel("Handle").fill(handle);
	await page.getByRole("checkbox", { name: "Anime" }).check();
	await page.getByRole("checkbox", { name: "Drama" }).check();
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(/\/discover$/);
	return made;
}

/** A failed run can leave an account signed out; sign it in again rather than lose it. */
export async function revive(page: Page, key: string, known: Account) {
	if ((await api(page, "GET", "/api/me")).status === 200) return known;
	await ok(page, "POST", "/api/auth/sign-in/email", { email: known.email, password: known.password });
	const fresh = { ...known, cookies: await page.context().cookies() };
	save({ ...accounts(), [key]: fresh });
	return fresh;
}

export function pageErrors(page: Page) {
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	return errors;
}

export async function still(page: Page) {
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
				.map((a) => a.finished.catch(() => null)),
		),
	);
}

/** No accessibility violation, nothing wider than the screen, and a picture as evidence. */
export async function check(page: Page, name: string) {
	await still(page);
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect.soft(violations.map((v) => `${v.id} ${v.nodes[0]?.target}`), `${name}: axe`).toEqual([]);
	const over = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
	);
	expect.soft(over, `${name}: fits the width`).toBeLessThanOrEqual(0);
	await page.screenshot({ path: `test-results/live/shots/${width()}-${name}.png` });
}

/** Every poster on screen has arrived. */
export async function posters(page: Page, name: string) {
	const images = page.getByRole("main").locator("img:visible");
	await expect(images.first(), `${name}: a poster`).toBeVisible();
	await expect
		.poll(
			() =>
				images.evaluateAll((all) =>
					(all as HTMLImageElement[])
						.filter((img) => {
							const box = img.getBoundingClientRect();
							return box.top < innerHeight && box.left < innerWidth && box.right > 0 && box.bottom > 0;
						})
						.filter((img) => !img.complete || img.naturalWidth === 0)
						.map((img) => img.currentSrc || img.src),
				),
			{ message: `${name}: broken images` },
		)
		.toEqual([]);
}

/**
 * Empties an account's lists and the named titles, so a journey can run again.
 * A review is deleted only where there is one: every write counts to 30 an hour.
 */
export async function forget(page: Page, titles: string[]) {
	const lists = await ok<{ items: { id: string }[] }>(page, "GET", "/api/lists");
	for (const list of lists.items) await ok(page, "DELETE", `/api/lists/${list.id}`);
	for (const path of titles) {
		const title = await ok<{ id: string }>(page, "GET", `/api/catalog/titles/${path}`);
		const { mine } = await ok<{ mine: unknown }>(page, "GET", `/api/titles/${title.id}/reviews`);
		if (mine) await ok(page, "DELETE", `/api/titles/${title.id}/review`);
		await api(page, "DELETE", `/api/tracking/${title.id}`);
	}
}
