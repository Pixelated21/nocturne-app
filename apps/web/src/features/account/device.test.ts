import { describe, expect, test } from "bun:test";

import { deviceName } from "./device";

const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";

describe("S19 a session is named after its browser and system", () => {
	test.each([
		[`${mac} Chrome/140.0 Safari/537.36`, "Chrome on macOS"],
		[`${mac} Version/19.0 Safari/605.1.15`, "Safari on macOS"],
		["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0", "Edge on Windows"],
		["Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36", "Chrome on Android"],
		["Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1", "Safari on iOS"],
		["Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", "Firefox on Linux"],
		["curl/8.0", "Unknown browser"],
		[null, "Unknown browser"],
	])("%s is %s", (userAgent, name) => {
		expect(deviceName(userAgent)).toBe(name);
	});
});
