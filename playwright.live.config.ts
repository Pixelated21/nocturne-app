/**
 * S24: the `@live` specs against a deployed site. Creates throwaway accounts and
 * deletes them at the end.
 *
 *   BASE_URL=https://nocturne.proximity-dev.com bun run test:e2e:live
 *
 * LIVE_IP=<edge address> reaches a host whose name this machine still resolves as
 * missing. KEEP=1 keeps the accounts for the next run (sign-up is limited to 5 an
 * hour per address); run once without it to delete them.
 */
import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.BASE_URL?.replace(/\/$/, "");
if (!baseURL) throw new Error("Set BASE_URL to the deployed site.");

const desktop = { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } };
const phone = { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } };
const journeys = /c0[1-589]-.*\.spec\.ts/;
const limits = /c07-.*\.spec\.ts/;

export default defineConfig({
	testDir: "./e2e/live",
	outputDir: "./test-results/live",
	forbidOnly: true,
	// One visitor at a time: every request comes from one address.
	workers: 1,
	timeout: 180_000,
	expect: { timeout: 20_000 },
	reporter: "list",
	use: {
		baseURL,
		launchOptions: process.env.LIVE_IP
			? { args: [`--host-resolver-rules=MAP ${new URL(baseURL).hostname} ${process.env.LIVE_IP}`] }
			: {},
	},
	projects: [
		{ name: "setup", testMatch: /setup\.ts/, teardown: "cleanup" },
		{ name: "cleanup", testMatch: /cleanup\.ts/, use: desktop },
		{ name: "desktop", testMatch: journeys, use: desktop, dependencies: ["setup"] },
		{ name: "phone", testMatch: journeys, use: phone, dependencies: ["setup"] },
		// Last: they use up the address's sign-in allowance for five minutes.
		{ name: "limits-desktop", testMatch: limits, use: desktop, dependencies: ["desktop", "phone"] },
		{ name: "limits-phone", testMatch: limits, use: phone, dependencies: ["desktop", "phone"] },
	],
});
