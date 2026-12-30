import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { ports, stack } from "./ports";

// The shipped images have none of e2e/test-api.ts's routes.
const testOnly = "needs a test-only API route";

const dev = `http://localhost:${ports.devWeb}`;
const built = `http://localhost:${ports.builtWeb}`;

test("through port 3001 /api/health answers", async ({ request }) => {
	const response = await request.get(`${dev}/api/health`);
	expect(response.status()).toBe(200);
	expect(await response.json()).toEqual({ ok: true, version: "e2e" });
});

test("through port 3001 a write keeps its body and Origin", async ({ request }) => {
	test.skip(stack, testOnly);
	const response = await request.post(`${dev}/api/auth/probe`, {
		data: { hello: "world" },
		headers: { origin: dev },
	});
	expect(await response.json()).toEqual({ body: '{"hello":"world"}', origin: dev });
});

test("through port 3001 a WebSocket upgrades and echoes", async ({ page }) => {
	test.skip(stack, testOnly);
	await page.goto(`${dev}/health`);
	const reply = await page.evaluate(
		() =>
			new Promise<string>((resolve, reject) => {
				const socket = new WebSocket(`ws://${location.host}/api/__test/echo`);
				socket.onopen = () => socket.send("hello");
				socket.onmessage = (event) => {
					resolve(String(event.data));
					socket.close();
				};
				socket.onerror = () => reject(new Error("upgrade failed"));
			}),
	);
	expect(reply).toBe("hello");
});

test("two concurrent SSR requests with different cookies never share query data", async ({
	playwright,
}, testInfo) => {
	test.skip(stack, testOnly);
	const count = 8;
	const markers = Array.from({ length: count }, (_, i) => `${testInfo.project.name}-user-${i}-end`);
	const pages = await Promise.all(
		markers.map(async (marker) => {
			const context = await playwright.request.newContext({
				extraHTTPHeaders: {
					cookie: `e2e_marker=${marker}; e2e_barrier=${count}`,
					authorization: "Bearer not-for-the-api",
					"x-forwarded-for": "203.0.113.9",
					"x-e2e-private": "1",
				},
			});
			const response = await context.get(`${built}/`);
			const html = await response.text();
			await context.dispose();
			return { marker, status: response.status(), html };
		}),
	);

	for (const { marker, status, html } of pages) {
		expect(status).toBe(200);
		// Only the cookie header reaches the API.
		expect(html).toContain(`${marker} leaked:none`);
		for (const other of markers.filter((value) => value !== marker)) {
			expect(html).not.toContain(other);
		}
	}
});

test("web /health answers", async ({ request }) => {
	const response = await request.get(`${built}/health`);
	expect(response.status()).toBe(200);
	expect(await response.json()).toEqual({ ok: true });
});

test("the built server bundle starts and reports ready", async ({ request }) => {
	const response = await request.get(`http://localhost:${ports.builtServer}/api/ready`);
	expect(response.status()).toBe(200);
	expect(await response.json()).toEqual({ ok: true, version: stack ? "e2e" : "e2e-built", catalog: "fixtures" });
});

for (const path of ["/", "/login"]) {
	test(`${path} hydrates with no console errors or critical axe violations`, async ({ page }) => {
		const errors: string[] = [];
		page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
		page.on("pageerror", (error) => errors.push(error.message));

		await page.goto(`${dev}${path}`);
		await expect(page.getByRole("heading").first()).toBeVisible();
		await page.waitForLoadState("networkidle");
		const results = await new AxeBuilder({ page }).analyze();
		await page.screenshot({ path: test.info().outputPath("page.png") });

		expect(results.violations.filter((violation) => violation.impact === "critical")).toEqual([]);
		expect(errors).toEqual([]);
	});
}
