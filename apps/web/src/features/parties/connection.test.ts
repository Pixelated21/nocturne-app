import { expect, test } from "bun:test";

import { createRoomConnection } from "./connection";

test("L5 a refused chat message is handed back, and not sent again by itself", () => {
	const sent: { t: string; clientId?: string }[] = [];
	const socket = { send: (data: string) => sent.push(JSON.parse(data)), close() {} } as unknown as WebSocket;
	const refused: (string | undefined)[] = [];
	const connection = createRoomConnection({
		open: () => socket,
		onFrame: (frame, text) => {
			if (frame.t === "error") refused.push(text);
		},
		onStatus: () => {},
		refetch: async () => true,
	});
	const receive = (frame: unknown) => socket.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
	const welcome = { v: 1, t: "welcome", self: "u", sessionId: "s", members: [], sharing: null, state: "lobby", lastMessageId: null };
	receive(welcome);
	const clientId = connection.say("too fast");
	receive({ v: 1, t: "error", code: "RATE_LIMITED", retryAfter: 3, clientId });
	expect(refused).toEqual(["too fast"]);
	sent.length = 0;
	receive(welcome);
	expect(sent.filter((frame) => frame.t === "chat")).toEqual([]);
	connection.close();
});
