import AxeBuilder from "@axe-core/playwright";
import { type Browser, devices, expect, type Page, test } from "@playwright/test";

import { ports, stack } from "./ports";

// S17 (c06: screen share), on the dev server. The picker is replaced by a canvas:
// everything after it, the peer connection included, is the browser's own.
const web = `http://localhost:${ports.devWeb}`;

type Capture = Window & { picker: "picture" | "black" | "cancel"; captured: MediaStream[]; made: RTCPeerConnection[] };

/** Records every connection, and answers the screen picker. */
function instrument() {
	const w = window as unknown as Capture;
	w.picker = "picture";
	w.captured = [];
	w.made = [];
	const Real = RTCPeerConnection;
	window.RTCPeerConnection = class extends Real {
		constructor(config?: RTCConfiguration) {
			super(config);
			w.made.push(this);
		}
	};
	if (!navigator.mediaDevices) return;
	navigator.mediaDevices.getDisplayMedia = async () => {
		if (w.picker === "cancel") throw new DOMException("Permission denied", "NotAllowedError");
		const canvas = Object.assign(document.createElement("canvas"), { width: 640, height: 360 });
		const context = canvas.getContext("2d") as CanvasRenderingContext2D;
		let n = 0;
		const draw = () => {
			context.fillStyle = w.picker === "black" ? "#000" : "#d0208a";
			context.fillRect(0, 0, 640, 360);
			if (w.picker !== "black") {
				context.fillStyle = "#fff";
				context.fillRect((n += 8) % 600, 20, 40, 40);
			}
		};
		draw();
		const timer = setInterval(() => {
			if (stream.getVideoTracks()[0]?.readyState === "ended") clearInterval(timer);
			draw();
		}, 50);
		const stream = canvas.captureStream(20);
		w.captured.push(stream);
		return stream;
	};
}

async function person(browser: Browser, handle: string, address: string, phone: boolean) {
	// Said in full: a new context otherwise takes the project's device.
	const context = await browser.newContext(
		phone
			? { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } }
			: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
	);
	await context.addInitScript(instrument);
	const page = await context.newPage();
	await page.setExtraHTTPHeaders({ "x-real-ip": address });
	await page.goto(`${web}/signup`);
	await page.waitForLoadState("networkidle");
	await page.getByLabel("Name").fill(handle);
	await page.getByLabel("Email").fill(`s17-${handle}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);
	const saved = await page.request.patch(`${web}/api/me/profile`, { data: { handle }, headers: { origin: web } });
	expect(saved.status()).toBe(200);
	return page;
}

const screen = (page: Page) => page.getByLabel("Shared screen");

/** Frames are being decoded, and they are not black. */
async function watching(page: Page) {
	await expect(screen(page)).toBeVisible({ timeout: 15_000 });
	const decoded = () =>
		page.evaluate(async () => {
			let frames = 0;
			for (const connection of (window as unknown as Capture).made) {
				if (connection.connectionState === "closed") continue;
				for (const report of (await connection.getStats()).values()) {
					if (report.type === "inbound-rtp" && report.kind === "video") frames += report.framesDecoded ?? 0;
				}
			}
			return frames;
		});
	await expect.poll(decoded, { timeout: 15_000 }).toBeGreaterThan(0);
	const first = await decoded();
	await expect.poll(decoded).toBeGreaterThan(first);
	const pixel = () =>
		screen(page).evaluate((video: HTMLVideoElement) => {
			const canvas = Object.assign(document.createElement("canvas"), { width: 16, height: 9 });
			const context = canvas.getContext("2d") as CanvasRenderingContext2D;
			context.drawImage(video, 0, 0, 16, 9);
			return [...context.getImageData(8, 6, 1, 1).data].slice(0, 3);
		});
	await expect.poll(async () => (await pixel())[0]).toBeGreaterThan(150);
}

async function check(page: Page, name: string) {
	await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect(violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
	expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
	if (process.env.EVIDENCE) {
		await page.screenshot({
			path: `docs/design-system/evidence/rendered/contact-app-${name}-${test.info().project.name}.png`,
			fullPage: true,
			animations: "disabled",
		});
	}
}

async function join(guest: Page, room: string) {
	await guest.goto(room);
	await guest.waitForLoadState("networkidle");
	await guest.getByRole("button", { name: "Join party" }).click();
	const dialog = guest.getByRole("alertdialog");
	await expect(dialog).toContainText("can learn your IP address");
	await dialog.getByRole("button", { name: "Join" }).click();
	await expect(guest.getByRole("button", { name: "Leave" })).toBeVisible();
}

async function cast(browser: Browser, phone: boolean) {
	const tag = `${phone ? "p" : "d"}${Date.now().toString(36).slice(-6)}`;
	const net = phone ? 60 : 30;
	// The host shares from a computer in both projects; the guests use the project's size.
	const host = await person(browser, `h_${tag}`, `198.51.117.${net + 1}`, false);
	const guest = await person(browser, `g_${tag}`, `198.51.117.${net + 2}`, phone);
	const late = await person(browser, `l_${tag}`, `198.51.117.${net + 3}`, phone);
	await host.goto(`${web}/parties/new`);
	await host.waitForLoadState("networkidle");
	await host.getByLabel("Name").fill(`Screen ${tag}`);
	await host.getByRole("button", { name: "Create party" }).click();
	await expect(host.getByRole("button", { name: "Share screen" })).toBeEnabled();
	const errors: string[] = [];
	for (const each of [host, guest, late]) each.on("pageerror", (error) => errors.push(error.message));
	const close = async () => {
		expect(errors).toEqual([]);
		for (const each of [host, guest, late]) await each.context().close();
	};
	return { host, guest, late, room: host.url(), close };
}

test("S17.1 S17.2 a guest decodes the host's screen, a latecomer too, and both ways of stopping clear it (P2)", async ({ browser }) => {
	test.setTimeout(90_000);
	const phone = test.info().project.name === "phone";
	const { host, guest, late, room, close } = await cast(browser, phone);
	await join(guest, room);
	await host.getByRole("button", { name: "Share screen" }).click();
	await expect(host.getByLabel("What you are sharing")).toBeVisible();
	await expect(host.getByText("No audio is being shared.")).toBeVisible();
	await watching(guest);
	await check(guest, "party-watching");
	await check(host, "party-sharing");

	await join(late, room);
	await watching(late);
	await expect(late.getByRole("button", { name: "Full screen" })).toBeVisible();

	// Our button.
	await host.getByRole("button", { name: "Stop sharing" }).click();
	for (const each of [guest, late]) {
		await expect(screen(each)).toHaveCount(0);
		await expect(each.getByText("Waiting for the host to share")).toBeVisible();
	}

	// The browser's own bar, which only ends the track.
	await host.getByRole("button", { name: "Share screen" }).click();
	await watching(guest);
	await host.evaluate(() => {
		(window as unknown as Capture).captured.at(-1)?.getVideoTracks()[0]?.dispatchEvent(new Event("ended"));
	});
	for (const each of [guest, late]) await expect(screen(each)).toHaveCount(0);
	await expect(host.getByRole("button", { name: "Share screen" })).toBeVisible();
	await close();
});

test("S17.5 a reload by guest or host recovers the picture, and leaving releases everything", async ({ browser }) => {
	test.setTimeout(90_000);
	const phone = test.info().project.name === "phone";
	const { host, guest, room, close } = await cast(browser, phone);
	await join(guest, room);
	await host.getByRole("button", { name: "Share screen" }).click();
	await watching(guest);

	await guest.reload();
	await watching(guest);

	await host.reload();
	await expect(screen(guest)).toHaveCount(0);
	await host.getByRole("button", { name: "Share screen" }).click();
	await watching(guest);

	// Leaving by the app's own navigation, so the page and its objects stay to be looked at.
	await host.getByRole("navigation").getByRole("link", { name: "Parties" }).first().click();
	await expect(host.getByRole("heading", { level: 1, name: "Watch parties" })).toBeVisible();
	const left = await host.evaluate(() => {
		const w = window as unknown as Capture;
		return {
			tracks: w.captured.flatMap((stream) => stream.getTracks().map((track) => track.readyState)),
			connections: w.made.map((connection) => connection.signalingState),
		};
	});
	expect(new Set(left.tracks)).toEqual(new Set(["ended"]));
	expect(new Set(left.connections)).toEqual(new Set(["closed"]));
	await expect(screen(guest)).toHaveCount(0);
	await close();
});

test("S17.3 two real connections offering at once settle without error", async ({ page }) => {
	test.skip(stack, "imports a source module, which only the dev server serves");
	await page.goto(`${web}/parties`);
	const result = await page.evaluate(async () => {
		const path = "/src/features/parties/peers.ts";
		const { createPeers } = await import(/* @vite-ignore */ path);
		const errors: string[] = [];
		const connections: RTCPeerConnection[] = [];
		const seen = new Set<string>();
		const sides: Record<string, ReturnType<typeof createPeers>> = {};
		for (const [self, other] of [["a", "b"], ["b", "a"]] as const) {
			sides[self] = createPeers({
				self,
				send: (signal: never) => setTimeout(() => sides[other].receive(self, self, signal), 30),
				createConnection: () => {
					const connection = new RTCPeerConnection();
					connections.push(connection);
					return connection;
				},
				onStream: (_: string, stream: MediaStream | null) => stream && seen.add(self),
				onFailed: () => errors.push("failed"),
				onError: (error: unknown) => errors.push(String(error)),
			});
		}
		const picture = () => {
			const canvas = document.createElement("canvas");
			canvas.getContext("2d")?.fillRect(0, 0, 1, 1);
			return canvas.captureStream();
		};
		sides.a.set("b", "b");
		sides.b.set("a", "a");
		sides.a.send("screen", picture());
		sides.b.send("screen", picture());
		const end = Date.now() + 10_000;
		while (Date.now() < end && !(seen.size === 2 && connections.every((c) => c.connectionState === "connected" && c.signalingState === "stable"))) {
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		const states = connections.map((c) => `${c.signalingState} ${c.connectionState}`);
		sides.a.close();
		sides.b.close();
		return { errors, states, seen: [...seen].sort() };
	});
	expect(result).toEqual({ errors: [], states: ["stable connected", "stable connected"], seen: ["a", "b"] });
});

test("S17.4 S17.7 a cancelled picker says nothing, a black source raises the hint, a phone says why it cannot share", async ({ browser }) => {
	test.setTimeout(90_000);
	const phone = test.info().project.name === "phone";
	const { host, guest, room, close } = await cast(browser, phone);
	await host.evaluate(() => {
		(window as unknown as Capture).picker = "cancel";
	});
	await host.getByRole("button", { name: "Share screen" }).click();
	await expect(host.getByRole("button", { name: "Share screen" })).toBeVisible();
	await expect(host.locator("[data-sonner-toast]")).toHaveCount(0);
	await expect(host.getByText(/protected|did not start|blocked/i)).toHaveCount(0);

	await host.evaluate(() => {
		(window as unknown as Capture).picker = "black";
	});
	await host.getByRole("button", { name: "Share screen" }).click();
	await expect(host.getByText("The picture is black.", { exact: false })).toBeVisible({ timeout: 12_000 });

	if (phone) {
		// A phone host: no button, and the reason.
		await guest.goto(`${web}/parties/new`);
		await guest.waitForLoadState("networkidle");
		await guest.getByLabel("Name").fill("Phone night");
		await guest.getByRole("button", { name: "Create party" }).click();
		await expect(guest.getByText("This browser cannot share its screen", { exact: false })).toBeVisible();
		await expect(guest.getByRole("button", { name: "Share screen" })).toHaveCount(0);
		await check(guest, "party-phone-host");
	} else {
		await join(guest, room);
		await expect(screen(guest)).toBeVisible({ timeout: 15_000 });
	}
	await close();
});
