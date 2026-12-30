import { describe, expect, test } from "bun:test";

import { createBlackDetector, createRoomMedia, type MediaState } from "./media";

function fakeStream(...kinds: string[]) {
	const tracks = kinds.map((kind) => {
		const track = Object.assign(new EventTarget(), {
			kind,
			enabled: true,
			stopped: false,
			stop() {
				track.stopped = true;
			},
		});
		return track;
	});
	return {
		id: crypto.randomUUID(),
		tracks,
		getTracks: () => tracks,
		getVideoTracks: () => tracks.filter((t) => t.kind === "video"),
		getAudioTracks: () => tracks.filter((t) => t.kind === "audio"),
	};
}

function room(capture?: () => Promise<unknown>, microphone?: () => Promise<unknown>) {
	const sent: Record<string, unknown>[] = [];
	const made: { closed: boolean }[] = [];
	let state = {} as MediaState;
	const media = createRoomMedia({
		send: (frame) => sent.push(frame),
		capture: capture as (() => Promise<MediaStream>) | undefined,
		microphone: microphone as (() => Promise<MediaStream>) | undefined,
		createConnection: () => {
			const connection = {
				closed: false,
				addTrack() {},
				removeTrack() {},
				getSenders: () => [],
				close() {
					connection.closed = true;
				},
			};
			made.push(connection);
			return connection as unknown as RTCPeerConnection;
		},
		onChange: (next) => {
			state = next;
		},
	});
	media.handle({
		v: 1,
		t: "welcome",
		self: "h",
		sessionId: "h1",
		members: [
			{ userId: "h", online: true, sessionId: "h1" },
			{ userId: "g", online: true, sessionId: "g1" },
		],
		sharing: null,
		state: "lobby",
		lastMessageId: null,
	});
	return { media, sent, made, state: () => state };
}

const refused = (name: string, message = "") => () => Promise.reject(Object.assign(new Error(message), { name }));

describe("screen sharing in a room", () => {
	test("cancelling the picker is not an error (S17.4, P10)", async () => {
		for (const name of ["NotAllowedError", "AbortError"]) {
			const host = room(refused(name, "Permission denied"));
			expect(await host.media.share()).toBe("cancelled");
			expect(host.sent).toEqual([]);
		}
	});

	test("a system block, a missing API and other failures are told apart (S17.4)", async () => {
		expect(await room(refused("NotAllowedError", "Permission denied by system")).media.share()).toBe("blocked");
		expect(await room(refused("NotSupportedError")).media.share()).toBe("unsupported");
		expect(await room(refused("NotReadableError")).media.share()).toBe("failed");
		expect(await room().media.share()).toBe("unsupported");
	});

	test("the browser's own stop bar stops it for everyone, like our button (S17.2, S17.5)", async () => {
		for (const how of ["bar", "button"]) {
			const captured = fakeStream("video");
			const host = room(async () => captured);
			expect(await host.media.share()).toBe("shared");
			expect(host.sent.at(-1)).toMatchObject({ t: "share", on: true });
			expect(host.state().noAudio).toBe(true);
			if (how === "bar") captured.tracks[0]?.dispatchEvent(new Event("ended"));
			else host.media.stop();
			expect(host.sent.at(-1)).toMatchObject({ t: "share", on: false });
			expect(captured.tracks.every((t) => t.stopped)).toBe(true);
			// The connection stays: voice may be on it.
			expect(host.made.some((c) => c.closed)).toBe(false);
			expect(host.state().local).toBeNull();
		}
	});

	test("after a reconnect the share is announced again on fresh connections (S17.5)", async () => {
		const host = room(async () => fakeStream("video", "audio"));
		await host.media.share();
		host.sent.length = 0;
		host.media.handle({
			v: 1,
			t: "welcome",
			self: "h",
			sessionId: "h2",
			members: [{ userId: "g", online: true, sessionId: "g1" }],
			sharing: null,
			state: "live",
			lastMessageId: null,
		});
		expect(host.sent[0]).toMatchObject({ t: "share", on: true });
		expect(host.made.map((c) => c.closed)).toEqual([true, false]);
	});

	test("leaving releases the tracks and connections, even mid-pick (S17.5)", async () => {
		const captured = fakeStream("video", "audio");
		const host = room(async () => captured);
		await host.media.share();
		host.media.close();
		expect(captured.tracks.every((t) => t.stopped)).toBe(true);
		expect(host.made.every((c) => c.closed)).toBe(true);

		const late = fakeStream("video");
		const picking = room(async () => late);
		const answer = picking.media.share();
		picking.media.close();
		expect(await answer).toBe("cancelled");
		expect(late.tracks[0]?.stopped).toBe(true);
	});
});

describe("protected video", () => {
	test("five seconds of black raises the hint, and a picture lowers it (S17.7, P10)", () => {
		const black = createBlackDetector();
		expect([black(0, 0), black(0, 4000), black(0, 5000)]).toEqual([false, false, true]);
		expect(black(120, 6000)).toBe(false);
		expect(black(0, 7000)).toBe(false);
		expect(black(null, 20_000)).toBe(false);
	});
});

describe("voice in a room", () => {
	const mic = () => {
		const captured = fakeStream("audio");
		let asked = 0;
		const open = async () => {
			asked++;
			return captured;
		};
		return { captured, open, asked: () => asked };
	};

	test("the microphone is asked for only on demand, and turning voice off stops the track (S18.1, P8)", async () => {
		const m = mic();
		const me = room(undefined, m.open);
		expect(m.asked()).toBe(0);
		await me.media.talk();
		expect([m.asked(), me.state().mic]).toEqual([1, m.captured as unknown as MediaStream]);
		expect(me.sent.filter((f) => f.t === "voice")).toEqual([{ v: 1, t: "voice", on: true }]);
		me.media.toggleMic();
		expect([m.captured.tracks[0]?.enabled, m.captured.tracks[0]?.stopped]).toEqual([false, false]);
		me.media.quiet();
		expect(m.captured.tracks[0]?.stopped).toBe(true);
		expect(me.sent.at(-1)).toEqual({ v: 1, t: "voice", on: false });
		expect(me.state().mic).toBeNull();
	});

	test("leaving stops the microphone, even while the prompt is still open (S18.1, P8)", async () => {
		const m = mic();
		const me = room(undefined, m.open);
		await me.media.talk();
		me.media.close();
		expect(m.captured.tracks[0]?.stopped).toBe(true);

		const late = mic();
		const picking = room(undefined, late.open);
		const answer = picking.media.talk();
		picking.media.close();
		await answer;
		expect(late.captured.tracks[0]?.stopped).toBe(true);
	});

	test("denied, missing, unplugged and unsupported are told apart (S18.5)", async () => {
		for (const [name, problem] of [
			["NotAllowedError", "denied"],
			["NotFoundError", "none"],
			["NotReadableError", "failed"],
		] as const) {
			const me = room(undefined, refused(name));
			await me.media.talk();
			expect(me.state().micProblem).toBe(problem);
			expect(me.sent).toEqual([]);
		}
		const none = room();
		await none.media.talk();
		expect(none.state().micProblem).toBe("unsupported");

		const m = mic();
		const me = room(undefined, m.open);
		await me.media.talk();
		m.captured.tracks[0]?.dispatchEvent(new Event("ended"));
		expect([me.state().micProblem, me.state().mic]).toEqual(["unplugged", null]);
		expect(me.sent.at(-1)).toEqual({ v: 1, t: "voice", on: false });
	});

	test("a muted member is not played, and their own mic is held off (S18.3)", async () => {
		const m = mic();
		const me = room(undefined, m.open);
		await me.media.talk();
		me.media.handle({ v: 1, t: "presence", userId: "g", sessionId: "g1", online: true, voice: true });
		me.media.handle({ v: 1, t: "muted", userId: "g", muted: true });
		expect([me.state().muted, Object.keys(me.state().voices)]).toEqual([["g"], []]);
		me.media.handle({ v: 1, t: "muted", userId: "h", muted: true });
		expect(m.captured.tracks[0]?.enabled).toBe(false);
		me.media.toggleMic();
		me.media.toggleMic();
		expect(m.captured.tracks[0]?.enabled).toBe(false);
		me.media.handle({ v: 1, t: "muted", userId: "h", muted: false });
		expect(m.captured.tracks[0]?.enabled).toBe(true);
	});
});
