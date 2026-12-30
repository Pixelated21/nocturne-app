/**
 * The party socket's messages (ARCHITECTURE.md section 5.2), checked on both
 * sides. Nothing here may import server code: the browser bundles it.
 */
import { type Static, type TSchema, Type as t } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

import type { PartyMessage, PartyState } from "../modules/parties/types";

export const maxFrameBytes = 32 * 1024;
export const maxChatLength = 500;
export const pingEveryMs = 25_000;

export const closeCodes = {
	replaced: 4000,
	sessionEnded: 4001,
	removed: 4003,
	flooding: 4008,
	ended: 4010,
	restarting: 4011,
} as const;

const strict = { additionalProperties: false } as const;
const v = t.Literal(1);
const id = t.String({ minLength: 1, maxLength: 64 });

const streamId = t.String({ minLength: 1, maxLength: 128 });
const description = t.Object(
	{ type: t.Union([t.Literal("offer"), t.Literal("answer")]), sdp: t.String() },
	strict,
);
const candidate = t.Object(
	{
		candidate: t.String(),
		sdpMid: t.Optional(t.Union([t.String(), t.Null()])),
		sdpMLineIndex: t.Optional(t.Union([t.Integer(), t.Null()])),
		usernameFragment: t.Optional(t.Union([t.String(), t.Null()])),
	},
	strict,
);
/** For one member's one socket: a signal for an earlier tab is dropped. */
const signalTo = { v, t: t.Literal("signal"), to: id, sessionId: id };
const signalFrom = { v, t: t.Literal("signal"), from: id, fromSessionId: id };

const clientFrame = t.Union([
	t.Object({ ...signalTo, description }, strict),
	t.Object({ ...signalTo, candidate }, strict),
	/** Whether the sender's microphone is on. */
	t.Object({ v, t: t.Literal("voice"), on: t.Boolean() }, strict),
	/** Host only. */
	t.Object({ v, t: t.Literal("share"), on: t.Boolean(), streamId }, strict),
	// The body's own limit applies after trimming.
	t.Object({ v, t: t.Literal("chat"), clientId: id, body: t.String() }, strict),
	t.Object({ v, t: t.Literal("ping") }, strict),
]);

const message = t.Object({
	id,
	clientId: t.String(),
	from: t.Union([t.String(), t.Null()]),
	kind: t.Union([t.Literal("user"), t.Literal("system")]),
	body: t.String(),
	createdAt: t.String(),
});

const serverFrame = t.Union([
	t.Object({
		v,
		t: t.Literal("welcome"),
		self: id,
		sessionId: id,
		/** `sessionId` is the socket to signal, for those who are connected. */
		members: t.Array(
			t.Object({
				userId: id,
				online: t.Boolean(),
				sessionId: t.Optional(id),
				voice: t.Optional(t.Boolean()),
				muted: t.Optional(t.Boolean()),
			}),
		),
		sharing: t.Union([t.Object({ userId: id, streamId }), t.Null()]),
		state: t.Union([t.Literal("lobby"), t.Literal("live"), t.Literal("ended")]),
		lastMessageId: t.Union([id, t.Null()]),
	}),
	t.Object({
		v,
		t: t.Literal("presence"),
		userId: id,
		sessionId: id,
		online: t.Boolean(),
		voice: t.Optional(t.Boolean()),
	}),
	/** The host's doing: everyone stops playing that member's voice. */
	t.Object({ v, t: t.Literal("muted"), userId: id, muted: t.Boolean() }),
	t.Object({ v, t: t.Literal("chat"), message }),
	t.Object({ ...signalFrom, description }),
	t.Object({ ...signalFrom, candidate }),
	t.Object({ v, t: t.Literal("share"), userId: id, on: t.Boolean(), streamId }),
	/** Settings changed: fetch the party again. The join code is never sent here. */
	t.Object({ v, t: t.Literal("party") }),
	t.Object({
		v,
		t: t.Literal("error"),
		code: t.Union([t.Literal("VALIDATION"), t.Literal("RATE_LIMITED"), t.Literal("FORBIDDEN")]),
		retryAfter: t.Optional(t.Number()),
		clientId: t.Optional(id),
	}),
]);

export type ClientFrame = Static<typeof clientFrame>;
export type ServerFrame =
	| Exclude<Static<typeof serverFrame>, { t: "chat" | "welcome" }>
	| { v: 1; t: "chat"; message: PartyMessage }
	| (Omit<Extract<Static<typeof serverFrame>, { t: "welcome" }>, "state"> & { state: PartyState });

const read = <T>(schema: TSchema, value: unknown) => (Value.Check(schema, value) ? (value as T) : null);

export const readClientFrame = (value: unknown) => read<ClientFrame>(clientFrame, value);
export const readServerFrame = (value: unknown) => read<ServerFrame>(serverFrame, value);
