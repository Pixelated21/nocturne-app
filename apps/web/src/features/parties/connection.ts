/**
 * One party socket that comes back after a drop (ARCHITECTURE.md section 5.2).
 * No framework here, so the tests drive it against a real server.
 */
import { type ClientFrame, pingEveryMs, readServerFrame, type ServerFrame } from "@nocturne/server/protocol";

export type RoomStatus = "connecting" | "open" | "reconnecting" | "replaced" | "removed" | "ended" | "closed";

/** Dropped, not dismissed: going away, lost, restarting. */
const retried = new Set([1001, 1006, 1012, 4011]);
const dismissed: Record<number, RoomStatus> = { 4000: "replaced", 4003: "removed", 4010: "ended" };

type Options = {
	open: () => WebSocket;
	/** `refused` is the text of a chat message the server turned away. */
	onFrame: (frame: ServerFrame, refused?: string) => void;
	onStatus: (status: RoomStatus, code?: number) => void;
	/**
	 * Fetches the party again to fill the gap: a browser hides why an upgrade
	 * failed. `false` means this person can no longer be there; a throw, try later.
	 */
	refetch: () => Promise<boolean>;
};

export function createRoomConnection({ open, onFrame, onStatus, refetch }: Options) {
	/** Said but not yet echoed back; sent again after a reconnect, stored once. */
	const unsent = new Map<string, string>();
	let socket: WebSocket | null = null;
	let ready = false;
	let stopped = false;
	let attempt = 0;
	let retry: ReturnType<typeof setTimeout> | undefined;
	let ping: ReturnType<typeof setInterval> | undefined;

	const send = (frame: ClientFrame) => socket?.send(JSON.stringify(frame));
	const sendChat = (clientId: string, body: string) => send({ v: 1, t: "chat", clientId, body });

	function connect() {
		const current = open();
		socket = current;
		current.onmessage = (event) => {
			let data: unknown;
			try {
				data = JSON.parse(String(event.data));
			} catch {
				return;
			}
			const frame = readServerFrame(data);
			if (!frame) return;
			if (frame.t === "welcome") {
				const returning = attempt > 0;
				attempt = 0;
				ready = true;
				ping = setInterval(() => send({ v: 1, t: "ping" }), pingEveryMs);
				for (const [clientId, body] of unsent) sendChat(clientId, body);
				onStatus("open");
				if (returning) void refetch().catch(() => null);
			}
			if (frame.t === "chat") unsent.delete(frame.message.clientId);
			const refused = frame.t === "error" && frame.clientId ? unsent.get(frame.clientId) : undefined;
			if (frame.t === "error" && frame.clientId) unsent.delete(frame.clientId);
			onFrame(frame, refused);
		};
		current.onclose = ({ code }) => {
			ready = false;
			clearInterval(ping);
			if (stopped) return;
			if (!retried.has(code)) {
				onStatus(dismissed[code] ?? "closed", code);
				return;
			}
			onStatus("reconnecting", code);
			wait();
		};
	}

	function wait() {
		// 1 s doubling to 30 s, spread so a restart is not met by everyone at once.
		const base = Math.min(30_000, 1000 * 2 ** attempt++);
		retry = setTimeout(async () => {
			const allowed = await refetch().catch(() => null);
			if (stopped) return;
			if (allowed === null) return wait();
			if (!allowed) return onStatus("closed");
			connect();
		}, base / 2 + Math.random() * (base / 2));
	}

	onStatus("connecting");
	connect();

	return {
		/** Signals, shares and voice: lost while away, and made again after the next welcome. */
		send(frame: Extract<ClientFrame, { t: "signal" | "share" | "voice" }>) {
			if (ready) send(frame);
		},
		/** Returns the id the echo will carry. */
		say(body: string) {
			const clientId = crypto.randomUUID();
			unsent.set(clientId, body);
			if (ready) sendChat(clientId, body);
			return clientId;
		},
		close() {
			stopped = true;
			clearTimeout(retry);
			clearInterval(ping);
			socket?.close();
		},
	};
}
