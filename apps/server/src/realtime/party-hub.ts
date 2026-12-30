/**
 * Who is connected to each party, in this one process (ARCHITECTURE.md section
 * 5.2). Sockets are keyed by the stable `ws.id`, never by the wrapper object,
 * which Elysia makes anew for every event (defect P1).
 */
import { type ClientFrame, closeCodes, maxChatLength, readClientFrame, type ServerFrame } from "./protocol";
import type { PartyMessage, PartyState } from "../modules/parties/types";

export const roomDefaults = {
	/** Session and membership are checked again this often; under the 60 s promised. */
	recheckMs: 45_000,
	hostAwayMs: 5 * 60_000,
};

const chatLimit = { max: 5, windowMs: 5000 };
/** Frames of any kind. Honest clients send a handful; past this the socket goes. */
const floodLimit = { max: 60, windowMs: 5000 };
/** Connecting a screen takes many signals at once, so they are counted apart. */
const signalLimit = { max: 200, windowMs: 10_000 };

export type RoomSocket = { send(data: string): unknown; close(code?: number, reason?: string): unknown };

export type Seat = { partyId: string; userId: string; host: boolean; headers: Headers };

export type RoomStore = {
	/** `null` when the session no longer lets this person be here; else why not. */
	refusal(seat: Seat): Promise<number | null>;
	snapshot(partyId: string): Promise<{
		state: PartyState;
		memberIds: string[];
		/** Silenced by the host. */
		mutedIds: string[];
		lastMessageId: string | null;
	}>;
	/** Stores once per `clientId`; `fresh` is false for a repeat. */
	say(seat: Seat, clientId: string, body: string): Promise<{ message: PartyMessage; fresh: boolean }>;
	abandon(partyId: string): Promise<void>;
	/** The first share moves a party from the lobby to live. */
	goLive(partyId: string): Promise<void>;
	openParties(): Promise<string[]>;
};

type Connection = Seat & {
	socketId: string;
	sessionId: string;
	socket: RoomSocket;
	frames: number[];
	chats: number[];
	signals: number[];
	/** Has had its `welcome`: only then can it be offered to or signalled. */
	welcomed: boolean;
	/** Says its microphone is on. */
	voice: boolean;
};

type Room = {
	seats: Map<string, Connection>;
	/** Keeps stored order and delivered order the same. */
	queue: Promise<unknown>;
	sharing: { userId: string; sessionId: string; streamId: string } | null;
	/** Changes made while this room is open: newer than a snapshot being read. */
	muted: Map<string, boolean>;
};

const within = (times: number[], at: number, windowMs: number) => {
	while (times.length && (times[0] as number) <= at - windowMs) times.shift();
	return times.length;
};

export function createPartyHub({
	store,
	log,
	recheckMs = roomDefaults.recheckMs,
	hostAwayMs = roomDefaults.hostAwayMs,
}: {
	store: RoomStore;
	log: (error: unknown) => void;
	recheckMs?: number;
	hostAwayMs?: number;
}) {
	const rooms = new Map<string, Room>();
	const connections = new Map<string, Connection>();
	const hostTimers = new Map<string, ReturnType<typeof setTimeout>>();
	let recheckTimer: ReturnType<typeof setInterval> | null = null;

	const send = (connection: Connection, frame: ServerFrame) => connection.socket.send(JSON.stringify(frame));
	const broadcast = (partyId: string, frame: ServerFrame) => {
		for (const each of rooms.get(partyId)?.seats.values() ?? []) send(each, frame);
	};
	const presence = (connection: Connection, online: boolean) =>
		broadcast(connection.partyId, {
			v: 1,
			t: "presence",
			userId: connection.userId,
			sessionId: connection.sessionId,
			online,
			voice: online && connection.voice,
		});

	const stayHost = (partyId: string) => {
		clearTimeout(hostTimers.get(partyId));
		hostTimers.delete(partyId);
	};
	const awaitHost = (partyId: string) => {
		stayHost(partyId);
		const timer = setTimeout(() => {
			hostTimers.delete(partyId);
			store.abandon(partyId).catch(log);
		}, hostAwayMs);
		timer.unref?.();
		hostTimers.set(partyId, timer);
	};

	/** The share belongs to one socket and ends with it. */
	const endShare = (connection: Connection) => {
		const room = rooms.get(connection.partyId);
		const sharing = room?.sharing;
		if (!room || sharing?.sessionId !== connection.sessionId) return;
		room.sharing = null;
		broadcast(connection.partyId, {
			v: 1,
			t: "share",
			userId: sharing.userId,
			on: false,
			streamId: sharing.streamId,
		});
	};

	/** Forgets a socket. Says nothing about presence: the caller knows why it went. */
	const forget = (connection: Connection) => {
		connections.delete(connection.socketId);
		const room = rooms.get(connection.partyId);
		if (room?.seats.get(connection.userId) === connection) room.seats.delete(connection.userId);
		endShare(connection);
		if (room && !room.seats.size) rooms.delete(connection.partyId);
		if (!connections.size && recheckTimer) {
			clearInterval(recheckTimer);
			recheckTimer = null;
		}
	};

	/** After a socket has gone for good: tells the room, and starts the host's clock. */
	const gone = (connection: Connection) => {
		presence(connection, false);
		if (connection.host && !rooms.get(connection.partyId)?.seats.has(connection.userId)) awaitHost(connection.partyId);
	};

	/** Out at once: nothing more it sends is read, whenever the socket finishes closing. */
	const drop = (connection: Connection, code: number) => {
		forget(connection);
		connection.socket.close(code);
		if (code !== closeCodes.ended) gone(connection);
	};

	async function recheck() {
		for (const connection of [...connections.values()]) {
			try {
				const code = await store.refusal(connection);
				if (code !== null && connections.has(connection.socketId)) drop(connection, code);
			} catch (error) {
				log(error);
			}
		}
	}

	async function chat(connection: Connection, frame: Extract<ClientFrame, { t: "chat" }>, at: number) {
		const body = frame.body.replaceAll("\u0000", "").trim();
		if (!body || [...body].length > maxChatLength) {
			return send(connection, { v: 1, t: "error", code: "VALIDATION", clientId: frame.clientId });
		}
		if (within(connection.chats, at, chatLimit.windowMs) >= chatLimit.max) {
			const retryAfter = Math.ceil(((connection.chats[0] as number) + chatLimit.windowMs - at) / 1000);
			return send(connection, { v: 1, t: "error", code: "RATE_LIMITED", retryAfter, clientId: frame.clientId });
		}
		connection.chats.push(at);
		const room = rooms.get(connection.partyId);
		if (!room) return;
		room.queue = room.queue
			.then(async () => {
				if (connections.get(connection.socketId) !== connection) return;
				const { message, fresh } = await store.say(connection, frame.clientId, body);
				if (fresh) broadcast(connection.partyId, { v: 1, t: "chat", message });
				else send(connection, { v: 1, t: "chat", message });
			})
			.catch(log);
		await room.queue;
	}

	function signal(connection: Connection, frame: Extract<ClientFrame, { t: "signal" }>) {
		const target = rooms.get(connection.partyId)?.seats.get(frame.to);
		// Gone, or back as another socket: the sender hears about that from presence.
		if (!target?.welcomed || target === connection || target.sessionId !== frame.sessionId) return;
		const from = { v: 1, t: "signal", from: connection.userId, fromSessionId: connection.sessionId } as const;
		send(
			target,
			"description" in frame ? { ...from, description: frame.description } : { ...from, candidate: frame.candidate },
		);
	}

	async function share(connection: Connection, { on, streamId }: Extract<ClientFrame, { t: "share" }>) {
		if (!connection.host) return send(connection, { v: 1, t: "error", code: "FORBIDDEN" });
		const room = rooms.get(connection.partyId);
		if (!room) return;
		if (!on) return endShare(connection);
		// Told before anything is awaited, so it stays ahead of the offers that follow.
		room.sharing = { userId: connection.userId, sessionId: connection.sessionId, streamId };
		broadcast(connection.partyId, { v: 1, t: "share", userId: connection.userId, on, streamId });
		try {
			await store.goLive(connection.partyId);
			broadcast(connection.partyId, { v: 1, t: "party" });
		} catch (error) {
			log(error);
		}
	}

	return {
		/** Takes a socket whose upgrade was allowed. */
		async join(socketId: string, seat: Seat, socket: RoomSocket) {
			const connection: Connection = {
				...seat,
				socketId,
				sessionId: crypto.randomUUID(),
				socket,
				frames: [],
				chats: [],
				signals: [],
				welcomed: false,
				voice: false,
			};
			const room: Room = rooms.get(seat.partyId) ?? {
				seats: new Map(),
				queue: Promise.resolve(),
				sharing: null,
				muted: new Map(),
			};
			rooms.set(seat.partyId, room);
			// One socket per person: the newest wins.
			const older = room.seats.get(seat.userId);
			// Before the new socket is seated, so its `welcome` still comes first.
			if (older) endShare(older);
			room.seats.set(seat.userId, connection);
			connections.set(socketId, connection);
			if (older) {
				connections.delete(older.socketId);
				older.socket.close(closeCodes.replaced);
			}
			if (!recheckTimer) {
				recheckTimer = setInterval(() => void recheck(), recheckMs);
				recheckTimer.unref?.();
			}
			try {
				// Removal or the end may have landed between the check and the upgrade.
				const code = await store.refusal(seat);
				const party = code === null ? await store.snapshot(seat.partyId) : null;
				if (connections.get(socketId) !== connection) return;
				if (!party) return drop(connection, code as number);
				if (seat.host) stayHost(seat.partyId);
				send(connection, {
					v: 1,
					t: "welcome",
					self: seat.userId,
					sessionId: connection.sessionId,
					members: party.memberIds.map((userId) => {
						const there = room.seats.get(userId);
						return {
							userId,
							online: !!there,
							sessionId: there?.welcomed ? there.sessionId : undefined,
							voice: !!there?.voice,
							muted: room.muted.get(userId) ?? party.mutedIds.includes(userId),
						};
					}),
					sharing: room.sharing && { userId: room.sharing.userId, streamId: room.sharing.streamId },
					state: party.state,
					lastMessageId: party.lastMessageId,
				});
				connection.welcomed = true;
				presence(connection, true);
			} catch (error) {
				log(error);
				// 1011 is not retried by the client; "restarting" is.
				if (connections.get(socketId) === connection) drop(connection, closeCodes.restarting);
			}
		},

		/** `raw` is whatever Elysia parsed: an object, or the text it could not parse. */
		async receive(socketId: string, raw: unknown) {
			const connection = connections.get(socketId);
			if (!connection) return;
			const at = Date.now();
			const frame = readClientFrame(raw);
			const [times, limit] =
				frame?.t === "signal" ? [connection.signals, signalLimit] : [connection.frames, floodLimit];
			if (within(times, at, limit.windowMs) >= limit.max) return drop(connection, closeCodes.flooding);
			times.push(at);
			if (!frame) return send(connection, { v: 1, t: "error", code: "VALIDATION" });
			if (frame.t === "chat") await chat(connection, frame, at);
			else if (frame.t === "signal") signal(connection, frame);
			else if (frame.t === "share") await share(connection, frame);
			else if (frame.t === "voice" && connection.voice !== frame.on) {
				connection.voice = frame.on;
				presence(connection, true);
			}
		},

		/** The socket closed, from either end. */
		left(socketId: string) {
			const connection = connections.get(socketId);
			if (!connection) return;
			forget(connection);
			gone(connection);
		},

		/** After the party's rows changed. */
		message: (partyId: string, message: PartyMessage) => broadcast(partyId, { v: 1, t: "chat", message }),
		changed: (partyId: string) => broadcast(partyId, { v: 1, t: "party" }),
		muted(partyId: string, userId: string, muted: boolean) {
			rooms.get(partyId)?.muted.set(userId, muted);
			broadcast(partyId, { v: 1, t: "muted", userId, muted });
		},
		dismiss(partyId: string, userId: string, code: number) {
			const connection = rooms.get(partyId)?.seats.get(userId);
			if (connection) drop(connection, code);
		},
		ended(partyId: string) {
			stayHost(partyId);
			for (const connection of [...(rooms.get(partyId)?.seats.values() ?? [])]) drop(connection, closeCodes.ended);
		},

		recheck,

		/** At boot every open party's host has the usual time to come back. */
		async restore() {
			for (const partyId of await store.openParties()) {
				if (!rooms.has(partyId)) awaitHost(partyId);
			}
		},

		/** Before the server stops: clients are told to come back. */
		shutdown() {
			for (const connection of [...connections.values()]) {
				forget(connection);
				connection.socket.close(closeCodes.restarting);
			}
			for (const partyId of [...hostTimers.keys()]) stayHost(partyId);
		},

		stats: () => ({
			rooms: rooms.size,
			sockets: connections.size,
			timers: hostTimers.size + (recheckTimer ? 1 : 0),
		}),
	};
}

export type PartyHub = ReturnType<typeof createPartyHub>;
