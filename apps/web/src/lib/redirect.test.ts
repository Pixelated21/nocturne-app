import { expect, test } from "bun:test";

import { safeRedirect } from "./redirect";

test("L3 a path on this site is kept", () => {
	for (const path of ["/friends", "/title/tv/1399?view=list", "/discover#top"]) {
		expect(safeRedirect(path)).toBe(path);
	}
});

test("L3 other sites, tricks and the sign-in forms are refused", () => {
	const bad = ["https://evil.test", "//evil.test", "/\\evil.test", "/\t/evil.test", "friends", "", 7, "/login", "/signup?redirect=/x"];
	for (const value of bad) expect(safeRedirect(value)).toBeUndefined();
});
