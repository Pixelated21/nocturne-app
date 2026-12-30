import type { PartyMessage, PartyRoom } from "@nocturne/server/parties";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { ApiRequestError } from "@/lib/errors";

import { createRoomConnection, type RoomStatus } from "./connection";
import { createRoomMedia, idleMedia, type MediaState, type RoomMedia, type ShareResult } from "./media";
import { iceServers, partyKeys, partyQuery } from "./queries";

export type RoomLive = {
	status: RoomStatus;
	/** This person's user id, once the socket has said. */
	self: string | null;
	/** By user id; unknown until the socket has said. */
	online: Record<string, boolean>;
	messages: PartyMessage[];
	say: (body: string) => void;
	/** Messages the server turned away, kept until sent again. */
	unsent: { id: string; text: string }[];
	resend: (id: string) => void;
	reconnect: () => void;
	media: MediaState;
	share: () => Promise<ShareResult>;
	stopSharing: () => void;
	talk: () => void;
	quiet: () => void;
	toggleMic: () => void;
};

/** Phones expose the API in places and then refuse every call, so they are out too. */
export function screenCapture() {
	const mobile = (navigator as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
	if (mobile || !navigator.mediaDevices?.getDisplayMedia) return undefined;
	return () =>
		navigator.mediaDevices.getDisplayMedia({
			video: { width: { max: 1280 }, height: { max: 720 }, frameRate: { max: 30 } },
			audio: true,
		});
}

const microphone = () =>
	navigator.mediaDevices?.getUserMedia
		? () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
		: undefined;

/** Used when the server cannot be asked: the same free STUN server it names. */
const fallbackIce: RTCConfiguration = { iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] };

/** Ids are time ordered, so they settle ties within a millisecond. */
const inOrder = (a: PartyMessage, b: PartyMessage) =>
	a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** The room's live side: the socket, who is here and what has been said. */
export function useRoom(room: PartyRoom, onRemoved: () => void): RoomLive {
	const queryClient = useQueryClient();
	const [status, setStatus] = useState<RoomStatus>("connecting");
	const [online, setOnline] = useState<Record<string, boolean>>({});
	const [heard, setHeard] = useState<PartyMessage[]>([]);
	const [attempt, setAttempt] = useState(0);
	const [unsent, setUnsent] = useState<{ id: string; text: string }[]>([]);
	const [self, setSelf] = useState<string | null>(null);
	const connection = useRef<ReturnType<typeof createRoomConnection> | null>(null);
	const [media, setMedia] = useState<MediaState>(idleMedia);
	const screen = useRef<RoomMedia | null>(null);
	const removed = useRef(onRemoved);
	removed.current = onRemoved;
	const { id } = room;
	const open = room.state !== "ended";

	useEffect(() => {
		if (!open) return;
		const again = () => void queryClient.invalidateQueries({ queryKey: partyKeys.all });
		const scheme = window.location.protocol === "https:" ? "wss" : "ws";
		let ice = fallbackIce;
		let live = false;
		const askIce = () =>
			iceServers(id).then(
				({ iceServers, iceTransportPolicy }) => {
					ice = { iceServers, iceTransportPolicy };
					room.configure(ice);
				},
				// Out of allowance or offline: what there is already will do.
				() => null,
			);
		const room = createRoomMedia({
			send: (frame) => current.send(frame),
			capture: screenCapture(),
			microphone: microphone(),
			createConnection: () => new RTCPeerConnection(ice),
			onChange: setMedia,
		});
		const current: ReturnType<typeof createRoomConnection> = createRoomConnection({
			open: () => new WebSocket(`${scheme}://${window.location.host}/api/parties/${encodeURIComponent(id)}/ws`),
			async refetch() {
				try {
					const party = await queryClient.fetchQuery({ ...partyQuery(id), staleTime: 0 });
					return party.member && party.state !== "ended";
				} catch (error) {
					if (error instanceof ApiRequestError && [401, 404].includes(error.status)) return false;
					throw error;
				}
			},
			onStatus(next) {
				setStatus(next);
				if (next !== "open") setOnline({});
				// A blip keeps the picture; being out of the party ends it.
				if (next === "removed" || next === "ended" || next === "closed" || next === "replaced") room.close();
				if (next === "removed") removed.current();
				if (next === "removed" || next === "ended" || next === "closed") again();
			},
			onFrame(frame, refused) {
				room.handle(frame);
				if (frame.t === "welcome") {
					void askIce();
					setSelf(frame.self);
					setOnline(Object.fromEntries(frame.members.map((m) => [m.userId, m.online])));
					again();
				} else if (frame.t === "presence") {
					setOnline((known) => ({ ...known, [frame.userId]: frame.online }));
				} else if (frame.t === "chat") {
					setHeard((list) => [...list.filter((m) => m.id !== frame.message.id), frame.message].slice(-200));
					// Somebody came or went: the member list is out of date.
					if (frame.message.kind === "system") again();
				} else if (frame.t === "party") {
					again();
					// Going live can change what may be handed out.
					void queryClient
						.fetchQuery({ ...partyQuery(id), staleTime: 0 })
						.then((party) => (party.state === "live" && !live ? ((live = true), askIce()) : null))
						.catch(() => null);
				} else if (frame.t === "error") {
					const { clientId } = frame;
					if (clientId && refused) setUnsent((list) => [...list, { id: clientId, text: refused }]);
					toast.error(frame.code === "FORBIDDEN" ? "Only the host can share" : "Message not sent", {
						description:
							frame.code === "RATE_LIMITED" ? "You are sending too fast. Wait a moment." : "It could not be read.",
					});
				}
			},
		});
		connection.current = current;
		screen.current = room;
		return () => {
			room.close();
			screen.current = null;
			setMedia(idleMedia);
			current.close();
			connection.current = null;
		};
	}, [id, open, attempt, queryClient]);

	const byId = new Map([...room.messages, ...heard].map((message) => [message.id, message]));
	return {
		status,
		self,
		online,
		messages: [...byId.values()].sort(inOrder),
		say: (body) => connection.current?.say(body),
		unsent,
		resend: (id) => {
			const found = unsent.find((message) => message.id === id);
			if (!found || !connection.current) return;
			setUnsent((list) => list.filter((message) => message.id !== id));
			connection.current.say(found.text);
		},
		reconnect: () => setAttempt((n) => n + 1),
		media,
		share: async () => (await screen.current?.share()) ?? "failed",
		stopSharing: () => screen.current?.stop(),
		talk: () => void screen.current?.talk(),
		quiet: () => screen.current?.quiet(),
		toggleMic: () => screen.current?.toggleMic(),
	};
}
