/**
 * The room's screen share and voice: capture, stop, and who sees and hears it.
 * It reads the socket's frames and drives the peer connections. No framework here.
 */
import type { ClientFrame, ServerFrame } from "@nocturne/server/protocol";

import { createPeers, type Peers } from "./peers";

export type MicProblem = "denied" | "none" | "unplugged" | "failed" | "unsupported";

export type MediaState = {
	/** This side's own capture, while sharing. */
	local: MediaStream | null;
	/** The shared screen as it arrives. */
	remote: MediaStream | null;
	/** Someone else is sharing. */
	sharing: boolean;
	/** Who that is. */
	sharer: string | null;
	noAudio: boolean;
	/** People this side could not connect to. */
	failed: string[];
	/** This side's microphone, while voice is on. */
	mic: MediaStream | null;
	/** This side muted itself. */
	micMuted: boolean;
	micProblem: MicProblem | null;
	/** What to play: members with voice on whom the host has not muted. */
	voices: Record<string, MediaStream>;
	/** Members with voice on. */
	talking: string[];
	/** Members the host has muted, this side perhaps among them. */
	muted: string[];
};

export const idleMedia: MediaState = {
	local: null,
	remote: null,
	sharing: false,
	sharer: null,
	noAudio: false,
	failed: [],
	mic: null,
	micMuted: false,
	micProblem: null,
	voices: {},
	talking: [],
	muted: [],
};

export type ShareResult = "shared" | "cancelled" | "blocked" | "unsupported" | "failed";

type Options = {
	send: (frame: Extract<ClientFrame, { t: "signal" | "share" | "voice" }>) => void;
	/** Absent where the browser cannot capture a screen. */
	capture?: () => Promise<MediaStream>;
	/** Absent where the browser cannot record. Only called from `talk`. */
	microphone?: () => Promise<MediaStream>;
	createConnection: () => RTCPeerConnection;
	onChange: (state: MediaState) => void;
};

export function createRoomMedia({ send, capture, microphone, createConnection, onChange }: Options) {
	let peers: Peers | null = null;
	let state = idleMedia;
	let self = "";
	let streamId = "";
	/** The shared stream as announced: any other stream from anyone is voice. */
	let screenId = "";
	let closed = false;
	let asking = false;
	const incoming = new Map<string, MediaStream>();
	const talking = new Set<string>();
	const muted = new Set<string>();

	const change = (changes: Partial<MediaState> = {}) => {
		const voices = [...incoming].filter(([userId]) => talking.has(userId) && !muted.has(userId));
		state = {
			...state,
			...changes,
			voices: Object.fromEntries(voices),
			talking: [...talking],
			muted: [...muted],
		};
		onChange(state);
	};
	const announce = (on: boolean) => send({ v: 1, t: "share", on, streamId });
	const release = (stream: MediaStream) => {
		for (const track of stream.getTracks()) track.stop();
	};
	/** Muted by oneself or by the host: the track stays, and carries silence. */
	const hold = (mic: MediaStream, micMuted: boolean) => {
		for (const track of mic.getAudioTracks()) track.enabled = !micMuted && !muted.has(self);
	};

	function stop() {
		const { local } = state;
		if (!local) return;
		release(local);
		peers?.send("screen", null);
		announce(false);
		change({ local: null, noAudio: false, failed: [] });
	}

	function quiet(micProblem: MicProblem | null = null) {
		const { mic } = state;
		if (!mic) return;
		release(mic);
		send({ v: 1, t: "voice", on: false });
		peers?.send("voice", null);
		change({ mic: null, micMuted: false, micProblem });
	}

	function ended() {
		screenId = "";
		change({ sharing: false, sharer: null, remote: null, failed: [] });
	}

	function arrived(userId: string, stream: MediaStream | null) {
		if (!stream) {
			incoming.delete(userId);
			change(userId === state.sharer ? { remote: null } : {});
		} else if (userId === state.sharer && stream.id === screenId) {
			change({ remote: stream });
		} else if (!stream.getVideoTracks().length) {
			// Voice is sound only; nobody but the sharer is shown a picture.
			incoming.set(userId, stream);
			change();
		}
	}

	return {
		handle(frame: ServerFrame) {
			if (frame.t === "welcome") {
				// Every welcome is a new session, so every connection starts over.
				peers?.close();
				self = frame.self;
				peers = createPeers({
					self,
					send: (signal) => send({ v: 1, t: "signal", ...signal } as Extract<ClientFrame, { t: "signal" }>),
					createConnection,
					onStream: arrived,
					onFailed: (userId) => change({ failed: [...new Set([...state.failed, userId])] }),
				});
				incoming.clear();
				talking.clear();
				muted.clear();
				for (const member of frame.members) {
					if (member.voice && member.userId !== self) talking.add(member.userId);
					if (member.muted) muted.add(member.userId);
				}
				const sharer = frame.sharing?.userId ?? null;
				screenId = frame.sharing?.streamId ?? "";
				change({ sharing: !!sharer, sharer, remote: null, failed: [] });
				for (const member of frame.members) {
					if (member.sessionId) peers.set(member.userId, member.sessionId);
				}
				if (state.local) {
					announce(true);
					peers.send("screen", state.local);
				}
				if (state.mic) {
					hold(state.mic, state.micMuted);
					send({ v: 1, t: "voice", on: true });
					peers.send("voice", state.mic);
				}
			} else if (frame.t === "presence") {
				if (frame.online) peers?.set(frame.userId, frame.sessionId);
				else peers?.drop(frame.userId);
				if (frame.userId === self) return;
				if (frame.online && frame.voice) talking.add(frame.userId);
				else {
					talking.delete(frame.userId);
					incoming.delete(frame.userId);
				}
				change(frame.online ? {} : { failed: state.failed.filter((userId) => userId !== frame.userId) });
			} else if (frame.t === "muted") {
				if (frame.muted) muted.add(frame.userId);
				else muted.delete(frame.userId);
				if (frame.userId === self && state.mic) hold(state.mic, state.micMuted);
				change();
			} else if (frame.t === "share") {
				if (!frame.on) return ended();
				screenId = frame.streamId;
				change({ sharing: true, sharer: frame.userId, failed: [] });
			} else if (frame.t === "signal") {
				peers?.receive(frame.from, frame.fromSessionId, frame);
			}
		},

		/** Asks for the microphone; call it from a click and nowhere else. */
		async talk() {
			if (state.mic || asking) return;
			if (!microphone) return change({ micProblem: "unsupported" });
			asking = true;
			change({ micProblem: null });
			let mic: MediaStream;
			try {
				mic = await microphone();
			} catch (error) {
				const { name } = error as Error;
				const micProblem =
					name === "NotAllowedError" ? "denied" : name === "NotFoundError" ? "none" : "failed";
				return change({ micProblem });
			} finally {
				asking = false;
			}
			if (closed) return release(mic);
			// Unplugged, or permission taken back: the track just ends.
			for (const track of mic.getAudioTracks()) {
				track.addEventListener("ended", () => {
					if (state.mic === mic) quiet("unplugged");
				});
			}
			hold(mic, false);
			change({ mic, micMuted: false });
			// Said before the track is offered, so others know what it is.
			send({ v: 1, t: "voice", on: true });
			peers?.send("voice", mic);
		},

		/** Voice off: the microphone is released, and its light goes out. */
		quiet: () => quiet(),

		toggleMic() {
			if (!state.mic) return;
			hold(state.mic, !state.micMuted);
			change({ micMuted: !state.micMuted });
		},

		/** New ICE servers, for the connections already made. */
		configure(config: RTCConfiguration) {
			peers?.configure(config);
		},

		async share(): Promise<ShareResult> {
			if (!capture) return "unsupported";
			let stream: MediaStream;
			try {
				stream = await capture();
			} catch (error) {
				const { name, message } = error as Error;
				if (name === "NotSupportedError") return "unsupported";
				// macOS and friends refuse under the same name as a cancelled picker.
				if (name === "NotAllowedError" && /system/i.test(message)) return "blocked";
				return name === "NotAllowedError" || name === "AbortError" ? "cancelled" : "failed";
			}
			if (closed || state.local) {
				release(stream);
				return "cancelled";
			}
			// The browser's own "Stop sharing" bar ends the track without asking us.
			for (const track of stream.getVideoTracks()) {
				track.addEventListener("ended", () => {
					if (state.local === stream) stop();
				});
			}
			streamId = stream.id;
			change({ local: stream, noAudio: !stream.getAudioTracks().length, failed: [] });
			announce(true);
			peers?.send("screen", stream);
			return "shared";
		},

		stop,

		/** Leaving: every track and connection goes. */
		close() {
			closed = true;
			stop();
			quiet();
			peers?.close();
		},
	};
}

export type RoomMedia = ReturnType<typeof createRoomMedia>;

/** Protected video is captured as black, and nothing says so (defect P10). */
export function createBlackDetector(afterMs = 5000) {
	let since: number | null = null;
	/** `brightest` is the lightest sampled pixel, 0 to 255; null when there is no frame yet. */
	return (brightest: number | null, at: number) => {
		if (brightest === null || brightest > 16) since = null;
		else since ??= at;
		return since !== null && at - since >= afterMs;
	};
}
