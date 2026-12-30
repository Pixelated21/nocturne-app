import { describe, expect, test } from "bun:test";

import { createPeers, type Signal } from "./peers";

/** Just enough of RTCPeerConnection's signalling state machine to collide offers. */
class FakeConnection {
	signalingState = "stable";
	connectionState = "new";
	closed = false;
	restarts = 0;
	remote: { type: string } | null = null;
	localDescription: { type: string; sdp: string } | null = null;
	senders: { track: unknown; parameters: { encodings: { maxBitrate?: number }[] } }[] = [];
	onnegotiationneeded: (() => void) | null = null;
	onicecandidate: ((event: unknown) => void) | null = null;
	ontrack: ((event: unknown) => void) | null = null;
	onconnectionstatechange: (() => void) | null = null;
	async setLocalDescription() {
		await Promise.resolve();
		const type = this.signalingState === "have-remote-offer" ? "answer" : "offer";
		this.localDescription = { type, sdp: "v=0" };
		this.signalingState = type === "offer" ? "have-local-offer" : "stable";
	}
	async setRemoteDescription(description: { type: string }) {
		await Promise.resolve();
		if (description.type === "answer" && this.signalingState !== "have-local-offer") throw new Error("wrong state");
		// A new offer over our own rolls ours back, as browsers do.
		this.signalingState = description.type === "offer" ? "have-remote-offer" : "stable";
		this.remote = description;
	}
	async addIceCandidate() {
		if (!this.remote) throw new Error("no remote description");
	}
	addTrack(track: unknown) {
		const parameters = { encodings: [{}] as { maxBitrate?: number }[] };
		const sender = { track, parameters };
		this.senders.push(sender);
		// Browsers fire it once for a batch of changes.
		if (this.senders.length === 1) queueMicrotask(() => this.onnegotiationneeded?.());
		return sender;
	}
	removeTrack(sender: unknown) {
		this.senders = this.senders.filter((each) => each !== sender);
		queueMicrotask(() => this.onnegotiationneeded?.());
	}
	getSenders() {
		return this.senders.map((sender) => ({
			track: sender.track,
			getParameters: () => sender.parameters,
			setParameters: async () => {},
		}));
	}
	restartIce() {
		this.restarts++;
		queueMicrotask(() => this.onnegotiationneeded?.());
	}
	close() {
		this.closed = true;
	}
	move(state: string) {
		this.connectionState = state;
		this.onconnectionstatechange?.();
	}
}

const stream = (...kinds: string[]) => {
	const tracks = kinds.map((kind) => ({ kind }));
	return { getTracks: () => tracks } as unknown as MediaStream;
};

const settle = () => Bun.sleep(10);

function side(self: string) {
	const made: FakeConnection[] = [];
	const sent: (Signal & { to: string; sessionId: string })[] = [];
	const failed: string[] = [];
	const errors: unknown[] = [];
	const peers = createPeers({
		self,
		send: (signal) => sent.push(signal),
		createConnection: () => {
			const connection = new FakeConnection();
			made.push(connection);
			return connection as unknown as RTCPeerConnection;
		},
		onStream: () => {},
		onFailed: (userId) => failed.push(userId),
		onError: (error) => errors.push(error),
	});
	return { peers, made, sent, failed, errors };
}

describe("peer connection manager", () => {
	test("offers the shared screen to everyone there, and to whoever arrives (S17.2, P2)", async () => {
		const host = side("h");
		host.peers.set("a", "a1");
		expect(host.made).toHaveLength(0);
		host.peers.send("screen", stream("video", "audio"));
		host.peers.set("b", "b1");
		await settle();
		expect(host.made).toHaveLength(2);
		expect(host.made.map((c) => c.senders.length)).toEqual([2, 2]);
		expect(host.sent.map((s) => [s.to, s.sessionId, s.description?.type])).toEqual([
			["a", "a1", "offer"],
			["b", "b1", "offer"],
		]);
	});

	test("both sides offering at once settles without error (S17.3)", async () => {
		const low = side("a");
		const high = side("b");
		low.peers.set("b", "sb");
		high.peers.set("a", "sa");
		low.peers.send("screen", stream("video"));
		high.peers.send("screen", stream("video"));
		await settle();
		const offers = [low.sent.shift(), high.sent.shift()] as Signal[];
		low.peers.receive("b", "sb", offers[1] as Signal);
		high.peers.receive("a", "sa", offers[0] as Signal);
		for (let turn = 0; turn < 4; turn++) {
			await settle();
			for (const signal of low.sent.splice(0)) high.peers.receive("a", "sa", signal);
			for (const signal of high.sent.splice(0)) low.peers.receive("b", "sb", signal);
		}
		expect([low.errors, high.errors]).toEqual([[], []]);
		expect(low.made[0]?.signalingState).toBe("stable");
		expect(high.made[0]?.signalingState).toBe("stable");
	});

	test("a new session replaces the old connection; dropping and closing release them (S17.5)", async () => {
		const host = side("h");
		host.peers.send("screen", stream("video"));
		host.peers.set("a", "a1");
		host.peers.set("a", "a1");
		expect(host.made).toHaveLength(1);
		host.peers.set("a", "a2");
		expect(host.made.map((c) => c.closed)).toEqual([true, false]);
		host.peers.drop("a");
		expect(host.made[1]?.closed).toBe(true);
		host.peers.set("b", "b1");
		host.peers.close();
		expect(host.made.every((c) => c.closed)).toBe(true);
	});

	test("a failed connection restarts ICE once, then reports it (S17.6)", async () => {
		const host = side("h");
		host.peers.send("screen", stream("video"));
		host.peers.set("a", "a1");
		const connection = host.made[0] as FakeConnection;
		connection.move("failed");
		expect([connection.restarts, host.failed]).toEqual([1, []]);
		connection.move("failed");
		expect([connection.restarts, host.failed]).toEqual([1, ["a"]]);
	});

	test("video to each guest is capped at 1.5 Mbps", async () => {
		const host = side("h");
		host.peers.send("screen", stream("video"));
		host.peers.set("a", "a1");
		host.made[0]?.move("connected");
		expect(host.made[0]?.senders[0]?.parameters.encodings[0]?.maxBitrate).toBe(1_500_000);
	});

	test("voice joins and leaves the same connection as the screen, without reopening it (S18.2)", async () => {
		const host = side("h");
		host.peers.set("a", "a1");
		host.peers.send("screen", stream("video"));
		host.peers.send("voice", stream("audio"));
		await settle();
		const connection = host.made[0] as FakeConnection;
		expect([host.made.length, connection.senders.length]).toEqual([1, 2]);
		connection.move("connected");
		expect(connection.senders.map((each) => each.parameters.encodings[0]?.maxBitrate)).toEqual([1_500_000, 32_000]);
		host.peers.send("screen", null);
		expect([connection.closed, connection.senders.length]).toEqual([false, 1]);
		host.peers.send("voice", null);
		expect([connection.closed, connection.senders.length]).toEqual([false, 0]);
		// With nothing left to send, a newcomer is not connected to.
		host.peers.set("b", "b1");
		expect(host.made).toHaveLength(1);
	});
});
