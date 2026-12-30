/**
 * The peer connections of one party (ARCHITECTURE.md section 10.1): one per
 * pair, with "perfect negotiation" so both sides may offer at once. No framework
 * here, and the connection is handed in, so the tests drive it without one.
 */
import type { ClientFrame } from "@nocturne/server/protocol";

const maxVideoBitrate = 1_500_000;
const maxVoiceBitrate = 32_000;

/** What this side can send: its shared screen and its microphone. */
type Slot = "screen" | "voice";

type Described = Extract<ClientFrame, { description: unknown }>["description"];
type Candidate = Extract<ClientFrame, { candidate: unknown }>["candidate"];
export type Signal = { description?: Described; candidate?: Candidate };

type Peer = {
	sessionId: string;
	connection: RTCPeerConnection;
	makingOffer: boolean;
	ignoring: boolean;
	restarted: boolean;
	sending: Partial<Record<Slot, RTCRtpSender[]>>;
	/** Incoming signals are applied one at a time, in the order they came. */
	queue: Promise<unknown>;
};

type Options = {
	self: string;
	send: (signal: Signal & { to: string; sessionId: string }) => void;
	createConnection: () => RTCPeerConnection;
	/** `null` when that person's connection is let go. */
	onStream: (userId: string, stream: MediaStream | null) => void;
	/** Failed again after one ICE restart. */
	onFailed: (userId: string) => void;
	onError?: (error: unknown) => void;
};

export function createPeers({ self, send, createConnection, onStream, onFailed, onError }: Options) {
	/** Who is connected, by user id, with the socket to signal. */
	const there = new Map<string, string>();
	const peers = new Map<string, Peer>();
	const outgoing = new Map<Slot, MediaStream>();

	function release(userId: string) {
		const peer = peers.get(userId);
		if (!peer) return;
		peers.delete(userId);
		peer.connection.close();
		onStream(userId, null);
	}

	function capBitrate({ connection, sending }: Peer) {
		for (const sender of connection.getSenders()) {
			const max =
				sender.track?.kind === "video"
					? maxVideoBitrate
					: sending.voice?.some((each) => each.track === sender.track)
						? maxVoiceBitrate
						: null;
			if (max === null) continue;
			const parameters = sender.getParameters();
			const encoding = parameters.encodings?.[0];
			if (!encoding) continue;
			encoding.maxBitrate = max;
			sender.setParameters(parameters).catch((error) => onError?.(error));
		}
	}

	/** Swaps what one slot sends; the connection renegotiates without reopening. */
	function attach(peer: Peer, slot: Slot) {
		for (const sender of peer.sending[slot] ?? []) peer.connection.removeTrack(sender);
		const stream = outgoing.get(slot);
		peer.sending[slot] = stream?.getTracks().map((track) => peer.connection.addTrack(track, stream)) ?? [];
	}

	function open(userId: string, sessionId: string) {
		const connection = createConnection();
		const peer: Peer = {
			sessionId,
			connection,
			makingOffer: false,
			ignoring: false,
			restarted: false,
			sending: {},
			queue: Promise.resolve(),
		};
		peers.set(userId, peer);
		const current = () => peers.get(userId) === peer;
		const describe = () => {
			const { type, sdp } = connection.localDescription as RTCSessionDescription;
			send({ to: userId, sessionId, description: { type: type as Described["type"], sdp } });
		};
		connection.onnegotiationneeded = async () => {
			try {
				peer.makingOffer = true;
				await connection.setLocalDescription();
				if (current()) describe();
			} catch (error) {
				if (current()) onError?.(error);
			} finally {
				peer.makingOffer = false;
			}
		};
		connection.onicecandidate = ({ candidate }) => {
			if (!candidate?.candidate || !current()) return;
			const { candidate: line, sdpMid, sdpMLineIndex, usernameFragment } = candidate;
			send({ to: userId, sessionId, candidate: { candidate: line, sdpMid, sdpMLineIndex, usernameFragment } });
		};
		connection.ontrack = ({ streams }) => {
			if (current() && streams[0]) onStream(userId, streams[0]);
		};
		connection.onconnectionstatechange = () => {
			if (!current()) return;
			if (connection.connectionState === "connected") {
				peer.restarted = false;
				capBitrate(peer);
			} else if (connection.connectionState === "failed") {
				if (peer.restarted) return onFailed(userId);
				peer.restarted = true;
				connection.restartIce();
			}
		};
		for (const slot of outgoing.keys()) attach(peer, slot);
		return peer;
	}

	async function apply(userId: string, peer: Peer, { description, candidate }: Signal) {
		const { connection } = peer;
		if (description) {
			const collision = description.type === "offer" && (peer.makingOffer || connection.signalingState !== "stable");
			// The lower user id is polite: it gives way, the other ignores.
			peer.ignoring = collision && self > userId;
			if (peer.ignoring) return;
			await connection.setRemoteDescription(description);
			if (description.type !== "offer") {
				// Tracks added to a connected pair get their limit once agreed.
				if (connection.connectionState === "connected") capBitrate(peer);
				return;
			}
			await connection.setLocalDescription();
			const answer = connection.localDescription as RTCSessionDescription;
			send({
				to: userId,
				sessionId: peer.sessionId,
				description: { type: answer.type as Described["type"], sdp: answer.sdp },
			});
		} else if (candidate) {
			try {
				await connection.addIceCandidate(candidate);
			} catch (error) {
				if (!peer.ignoring) throw error;
			}
		}
	}

	return {
		/** Someone is connected. A new session means a new connection. */
		set(userId: string, sessionId: string) {
			if (userId === self) return;
			there.set(userId, sessionId);
			const peer = peers.get(userId);
			if (peer && peer.sessionId === sessionId) return;
			release(userId);
			if (outgoing.size) open(userId, sessionId);
		},
		drop(userId: string) {
			there.delete(userId);
			release(userId);
		},
		/** What this side sends to everyone in one slot, now and as they arrive. */
		send(slot: Slot, stream: MediaStream | null) {
			if (stream) outgoing.set(slot, stream);
			else outgoing.delete(slot);
			for (const [userId, sessionId] of there) {
				const peer = peers.get(userId);
				if (peer) attach(peer, slot);
				else if (stream) open(userId, sessionId);
			}
		},
		/** For ICE servers that arrive or change after a connection was made. */
		configure(config: RTCConfiguration) {
			for (const { connection } of peers.values()) connection.setConfiguration?.(config);
		},
		receive(userId: string, sessionId: string, signal: Signal) {
			let peer = peers.get(userId);
			if (peer?.sessionId !== sessionId) {
				release(userId);
				there.set(userId, sessionId);
				peer = open(userId, sessionId);
			}
			const to = peer;
			to.queue = to.queue
				.then(() => (peers.get(userId) === to ? apply(userId, to, signal) : undefined))
				.catch((error) => {
					if (peers.get(userId) === to) onError?.(error);
				});
		},
		close() {
			outgoing.clear();
			for (const userId of [...peers.keys()]) release(userId);
			there.clear();
		},
	};
}

export type Peers = ReturnType<typeof createPeers>;
