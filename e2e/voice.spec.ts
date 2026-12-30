import AxeBuilder from "@axe-core/playwright";
import { type Browser, devices, expect, type Page, test } from "@playwright/test";

import { ports } from "./ports";

// S18 (c06: voice and host controls), on the dev server. The microphone is
// Chromium's fake device; the peer connections and the sound are real.
const web = `http://localhost:${ports.devWeb}`;

test.use({
	launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

type Mic = Window & {
	mic: "ok" | "denied" | "none";
	asked: number;
	captured: MediaStream[];
	made: RTCPeerConnection[];
};

/** Counts prompts, records tracks and connections, and can refuse the microphone. */
function instrument() {
	const w = window as unknown as Mic;
	w.mic = "ok";
	w.asked = 0;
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
	// The screen picker: a canvas that keeps drawing.
	navigator.mediaDevices.getDisplayMedia = async () => {
		const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
		const context = canvas.getContext("2d") as CanvasRenderingContext2D;
		let n = 0;
		setInterval(() => {
			context.fillStyle = n++ % 2 ? "#d0208a" : "#fff";
			context.fillRect(0, 0, 320, 180);
		}, 50);
		return canvas.captureStream(20);
	};
	const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
	navigator.mediaDevices.getUserMedia = async (constraints) => {
		w.asked++;
		if (w.mic === "denied") throw new DOMException("Permission denied", "NotAllowedError");
		if (w.mic === "none") throw new DOMException("Requested device not found", "NotFoundError");
		const stream = await real(constraints);
		w.captured.push(stream);
		return stream;
	};
}

async function person(browser: Browser, handle: string, address: string, phone: boolean) {
	// Said in full: a new context otherwise takes the project's device.
	const context = await browser.newContext({
		...(phone
			? { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } }
			: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } }),
		permissions: ["microphone"],
	});
	await context.addInitScript(instrument);
	const page = await context.newPage();
	await page.setExtraHTTPHeaders({ "x-real-ip": address });
	await page.goto(`${web}/signup`);
	await page.waitForLoadState("networkidle");
	await page.getByLabel("Name").fill(handle);
	await page.getByLabel("Email").fill(`s18-${handle}@example.test`);
	await page.getByLabel("Password").fill("correct-horse-battery");
	await page.getByRole("button", { name: "Create account" }).click();
	await expect(page).toHaveURL(`${web}/onboarding`);
	const saved = await page.request.patch(`${web}/api/me/profile`, { data: { handle }, headers: { origin: web } });
	expect(saved.status()).toBe(200);
	return page;
}

let serial = 0;

async function cast(browser: Browser, count: number) {
	const phone = test.info().project.name === "phone";
	const tag = `${phone ? "p" : "d"}${Date.now().toString(36).slice(-6)}`;
	const net = (phone ? 100 : 80) + 5 * serial++;
	const people: { page: Page; handle: string }[] = [];
	for (let i = 0; i < count; i++) {
		const handle = `v${i}_${tag}`;
		people.push({ page: await person(browser, handle, `198.51.117.${net + i}`, phone && i > 0), handle });
	}
	const errors: string[] = [];
	for (const { page } of people) page.on("pageerror", (error) => errors.push(error.message));
	const close = async () => {
		expect(errors).toEqual([]);
		for (const { page } of people) await page.context().close();
	};
	return { people, tag, close };
}

async function host(page: Page, name: string, secret: boolean) {
	await page.goto(`${web}/parties/new`);
	await page.waitForLoadState("networkidle");
	await page.getByLabel("Name").fill(name);
	if (secret) await page.getByLabel("Private, join by code").check();
	await page.getByRole("button", { name: "Create party" }).click();
	await expect(page.getByRole("button", { name: "End party" })).toBeVisible();
	return page.url();
}

async function join(guest: Page, room: string) {
	await guest.goto(room);
	await guest.waitForLoadState("networkidle");
	await guest.getByRole("button", { name: "Join party" }).click();
	await guest.getByRole("alertdialog").getByRole("button", { name: "Join" }).click();
	await expect(guest.getByRole("button", { name: "Leave" })).toBeVisible();
}

const talk = async (page: Page) => {
	await page.getByRole("button", { name: "Voice off" }).click();
	await expect(page.getByRole("button", { name: "Voice on" })).toBeVisible();
};

/** Audio packets received, over every connection still open. */
const heard = (page: Page) =>
	page.evaluate(async () => {
		const bySender: number[] = [];
		for (const connection of (window as unknown as Mic).made) {
			if (connection.connectionState === "closed") continue;
			let packets = 0;
			for (const report of (await connection.getStats()).values()) {
				if (report.type === "inbound-rtp" && report.kind === "audio") packets += report.packetsReceived ?? 0;
			}
			bySender.push(packets);
		}
		return bySender;
	});

/** Sound is arriving from this many others, and still arriving. */
async function hears(page: Page, others: number) {
	await expect(page.getByTestId("voice")).toHaveCount(others, { timeout: 15_000 });
	const sources = async () => (await heard(page)).filter((packets) => packets > 0).length;
	await expect.poll(sources, { timeout: 15_000 }).toBeGreaterThanOrEqual(others);
	const total = async () => (await heard(page)).reduce((a, b) => a + b, 0);
	const first = await total();
	await expect.poll(total).toBeGreaterThan(first);
}

const row = (page: Page, handle: string) =>
	page.getByRole("region", { name: "In the party" }).getByRole("listitem").filter({ hasText: `@${handle}` });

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

test("c06-party public: created, joined by three, voice, mute, lock, remove and end (S18.1 S18.2 S18.3 S18.7)", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const { people, tag, close } = await cast(browser, 3);
	const [a, b, c] = people as [(typeof people)[number], (typeof people)[number], (typeof people)[number]];
	const room = await host(a.page, `Voice ${tag}`, false);
	await join(b.page, room);
	await join(c.page, room);

	// S18.1: nothing is asked for before a click.
	for (const { page } of people) expect(await page.evaluate(() => (window as unknown as Mic).asked)).toBe(0);

	// S18.2: the two guests hear each other, and the host, who only listens, hears both.
	await talk(b.page);
	await talk(c.page);
	await hears(b.page, 1);
	await hears(c.page, 1);
	await hears(a.page, 2);
	await expect(row(a.page, b.handle)).toContainText("voice on");
	await expect(row(a.page, b.handle)).toContainText("speaking", { timeout: 10_000 });
	await check(c.page, "party-voice-guest");

	// S18.3: muted for everyone, whatever the muted browser does.
	await a.page.getByRole("button", { name: `Mute @${b.handle}` }).click();
	await expect(b.page.getByText("The host muted you.", { exact: false })).toBeVisible();
	await expect(a.page.getByTestId("voice")).toHaveCount(1);
	await expect(c.page.getByTestId("voice")).toHaveCount(0);
	// A client that ignores it and keeps sending is still not played.
	await b.page.evaluate(() => {
		for (const stream of (window as unknown as Mic).captured) {
			for (const track of stream.getTracks()) track.enabled = true;
		}
	});
	await expect(c.page.getByTestId("voice")).toHaveCount(0);
	await expect(row(c.page, b.handle)).toContainText("muted by host");
	await check(a.page, "party-voice-host");
	await a.page.getByRole("button", { name: `Unmute @${b.handle}` }).click();
	await hears(c.page, 1);

	// S18.1: voice off stops the track.
	await c.page.getByRole("button", { name: "Voice on" }).click();
	expect(
		await c.page.evaluate(() =>
			(window as unknown as Mic).captured.flatMap((s) => s.getTracks().map((t) => t.readyState)),
		),
	).toEqual(["ended"]);
	await expect(b.page.getByTestId("voice")).toHaveCount(0);
	await expect(a.page.getByTestId("voice")).toHaveCount(1);

	// Voice and the shared screen ride one connection: each comes and goes alone.
	await talk(c.page);
	await talk(a.page);
	await hears(c.page, 2);
	const picture = c.page.getByLabel("Shared screen");
	const playing = () => picture.evaluate((video: HTMLVideoElement) => video.currentTime);
	for (let turn = 0; turn < 2; turn++) {
		await a.page.getByRole("button", { name: "Share screen" }).click();
		await expect(picture).toBeVisible({ timeout: 15_000 });
		await expect.poll(playing, { timeout: 15_000 }).toBeGreaterThan(0.5);
		await hears(c.page, 2);
		await a.page.getByRole("button", { name: "Stop sharing" }).click();
		await expect(picture).toHaveCount(0);
		await hears(c.page, 2);
	}
	await a.page.getByRole("button", { name: "Voice on" }).click();
	await expect(c.page.getByTestId("voice")).toHaveCount(1);
	await c.page.getByRole("button", { name: "Voice on" }).click();

	await a.page.getByRole("button", { name: "Lock", exact: true }).click();
	await expect(a.page.getByRole("button", { name: "Unlock" })).toBeVisible();
	await a.page.getByRole("button", { name: `Remove @${b.handle}` }).click();
	await a.page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
	await expect(b.page.getByText("You were removed from this party")).toBeVisible();
	await expect(a.page.getByTestId("voice")).toHaveCount(0);
	// Being removed releases the microphone too.
	await expect
		.poll(() =>
			b.page.evaluate(() =>
				(window as unknown as Mic).captured.flatMap((s) => s.getTracks().map((t) => t.readyState)),
			),
		)
		.toEqual(["ended"]);

	await a.page.getByRole("button", { name: "End party" }).click();
	await a.page.getByRole("alertdialog").getByRole("button", { name: "End party" }).click();
	await expect(c.page.getByText("This party has ended")).toBeVisible();
	await close();
});

test("c06-party private: by code, a new code, visibility, and microphone trouble leaves chat working (S18.5 S18.7)", async ({
	browser,
}) => {
	test.setTimeout(120_000);
	const { people, tag, close } = await cast(browser, 2);
	const [a, b] = people as [(typeof people)[number], (typeof people)[number]];
	await host(a.page, `Quiet ${tag}`, true);
	const code = a.page.getByTestId("join-code");
	const first = await code.innerText();
	await a.page.getByRole("button", { name: "New code" }).click();
	await expect(code).not.toHaveText(first);
	await b.page.goto(`${web}/parties`);
	await b.page.waitForLoadState("networkidle");
	await b.page.getByLabel("Join code").fill(await code.innerText());
	await b.page.getByRole("button", { name: "Join", exact: true }).click();
	await expect(b.page.getByRole("button", { name: "Leave" })).toBeVisible();

	const say = async (text: string) => {
		await b.page.getByRole("textbox", { name: "Message" }).fill(text);
		await b.page.getByRole("button", { name: "Send" }).click();
		await expect(a.page.getByText(text)).toBeVisible();
	};
	const set = (mic: Mic["mic"]) =>
		b.page.evaluate((value) => {
			(window as unknown as Mic).mic = value;
		}, mic);

	for (const [mic, words] of [
		["denied", "Microphone permission was denied."],
		["none", "No microphone was found."],
	] as const) {
		await set(mic);
		await b.page.getByRole("button", { name: "Voice off" }).click();
		await expect(b.page.getByText(words, { exact: false })).toBeVisible();
		await say(`after ${mic}`);
	}

	await set("ok");
	await talk(b.page);
	await hears(a.page, 1);
	// Unplugged: the browser ends the track.
	await b.page.evaluate(() => {
		(window as unknown as Mic).captured.at(-1)?.getAudioTracks()[0]?.dispatchEvent(new Event("ended"));
	});
	await expect(b.page.getByText("The microphone stopped", { exact: false })).toBeVisible();
	await expect(b.page.getByRole("button", { name: "Voice off" })).toBeVisible();
	await expect(a.page.getByTestId("voice")).toHaveCount(0);
	await say("after unplugging");
	await check(b.page, "party-voice-trouble");

	await a.page.getByLabel("Private, join by code").uncheck();
	await a.page.getByRole("button", { name: "Save" }).click();
	await expect(a.page.getByText(/^Public, \d of \d$/)).toBeVisible();
	await a.page.getByRole("button", { name: "End party" }).click();
	await a.page.getByRole("alertdialog").getByRole("button", { name: "End party" }).click();
	await expect(b.page.getByText("This party has ended")).toBeVisible();
	await close();
});
