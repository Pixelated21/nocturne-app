import type { PartyDoor, PartyRoom } from "@nocturne/server/parties";
import { Band } from "@nocturne/ui/components/stage";
import { Button, buttonVariants } from "@nocturne/ui/components/button";
import { ConfirmDialog } from "@nocturne/ui/components/confirm-dialog";
import { Field, SelectField } from "@nocturne/ui/components/field";
import { ChatPanel, MemberList, PartyStage } from "@nocturne/ui/components/party";
import { RailSkeleton, StateBlock } from "@nocturne/ui/components/states";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Mic, MicOff } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Page } from "@/components/pages";
import { friendsQuery } from "@/features/friends/queries";
import { ApiRequestError } from "@/lib/errors";

import { Refusal, sizes } from "./forms";
import { partyDetail } from "./parties-page";
import { joinPartyMutation, partyMutation, partyQuery } from "./queries";
import { JoinButton, NetworkNotice } from "./network-notice";
import { SharedStage } from "./stage";
import { type RoomLive, screenCapture, useRoom } from "./use-room";
import { MicNotice, useSpeaking, Voices } from "./voice";

const back = (
	<Link to="/parties" className={buttonVariants({ variant: "secondary" })}>
		All watch parties
	</Link>
);

const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Door({ party }: { party: PartyDoor }) {
	const join = useMutation(joinPartyMutation(useQueryClient()));
	const full = party.members >= party.maxSize;
	return (
		<>
			<Band backdrop={party.backdrop}>
				<h1 className="text-3xl break-words md:text-5xl">{party.name}</h1>
				<p className="text-sm">{partyDetail(party)}</p>
				{party.invited ? <p className="text-sm font-bold">@{party.host} invited you.</p> : null}
				{party.locked || full ? null : (
					<JoinButton
						label="Join party"
						name={party.name}
						confirm={!party.invited}
						disabled={join.isPending}
						onJoin={() => join.mutate({ partyId: party.id })}
					/>
				)}
			</Band>
			<Page>
				<div className="max-w-xl space-y-4">
					{party.locked ? (
						<p role="status" className="text-sm font-semibold">
							The host has locked this party.
						</p>
					) : full ? (
						<PartyStage room="full" />
					) : null}
					<Refusal error={join.error} />
					<NetworkNotice />
					<div>{back}</div>
				</div>
			</Page>
		</>
	);
}

function Invites({ room }: { room: PartyRoom }) {
	const friends = useQuery(friendsQuery());
	const act = useMutation(partyMutation(useQueryClient(), room.id));
	const [asked, setAsked] = useState<string[]>([]);
	const here = new Set(room.members.map((member) => member.id));
	const away = friends.data?.items.filter((friend) => !here.has(friend.id));
	return (
		<section aria-label="Invite friends" className="rounded-md bg-card p-5">
			<h2 className="text-xl">Invite friends</h2>
			{!away ? (
				<p role="status" className="text-sm text-muted-foreground">
					{friends.isError ? friends.error.message : "Loading"}
				</p>
			) : !away.length ? (
				<p className="text-sm text-muted-foreground">No friends left to invite.</p>
			) : (
				<ul>
					{away.map((friend) => (
						<li key={friend.id} className="flex min-h-11 items-center justify-between gap-3 py-1 text-sm">
							<span>@{friend.handle}</span>
							<Button
								variant="ghost"
								aria-label={`${asked.includes(friend.id) ? "Invited" : "Invite"} @${friend.handle}`}
								disabled={asked.includes(friend.id)}
								onClick={() =>
									act.mutate(
										{ do: "invite", userId: friend.id },
										{ onSuccess: () => setAsked((ids) => [...ids, friend.id]) },
									)
								}
							>
								{asked.includes(friend.id) ? "Invited" : "Invite"}
							</Button>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

function Settings({ room }: { room: PartyRoom }) {
	const act = useMutation(partyMutation(useQueryClient(), room.id));
	return (
		<form
			aria-label="Party settings"
			className="space-y-3 rounded-md bg-card p-5"
			onSubmit={(event) => {
				event.preventDefault();
				const form = new FormData(event.currentTarget);
				act.mutate(
					{
						do: "update",
						changes: {
							name: String(form.get("name")),
							visibility: form.get("private") ? "private" : "public",
							maxSize: Number(form.get("size")),
						},
					},
					{ onSuccess: () => toast.success("Saved") },
				);
			}}
		>
			<h2 className="text-xl">Settings</h2>
			<Field id="rename" name="name" label="Name" defaultValue={room.name} maxLength={60} required />
			<SelectField id="seats" name="size" label="Seats, you included" defaultValue={String(room.maxSize)}>
				{sizes.map((size) => (
					<option key={size} value={size}>
						{size}
					</option>
				))}
			</SelectField>
			<label className="flex min-h-11 items-center gap-3 text-sm">
				<input type="checkbox" name="private" defaultChecked={room.visibility === "private"} className="size-6 accent-pink" />
				Private, join by code
			</label>
			<Button type="submit" variant="secondary" disabled={act.isPending}>
				Save
			</Button>
		</form>
	);
}

type Ask = { kind: "end" | "leave" } | { kind: "remove"; id: string; handle: string };

function Lobby({ room, live }: { room: PartyRoom; live: RoomLive }) {
	const act = useMutation(partyMutation(useQueryClient(), room.id));
	const navigate = useNavigate();
	const [ask, setAsk] = useState<Ask | null>(null);
	const host = room.role === "host";
	const { media } = live;
	const me = live.self;
	const speaking = useSpeaking(media.mic && me ? { ...media.voices, [me]: media.mic } : media.voices);
	const handle = (id: string) => `@${room.members.find((m) => m.id === id)?.handle ?? "someone"}`;
	const unheard = media.failed.filter((id) => id !== media.sharer);

	if (room.state === "ended" || live.status === "ended") {
		return (
			<div className="max-w-xl space-y-4">
				<PartyStage room="ended" />
				{back}
			</div>
		);
	}

	if (live.status === "replaced") {
		return (
			<StateBlock
				kind="info"
				label="Party"
				title="This party is open in another tab"
				actions={<Button onClick={live.reconnect}>Use this tab</Button>}
			>
				You can be connected from one place at a time.
			</StateBlock>
		);
	}

	const hostAway = !host && room.members.some((each) => each.role === "host" && live.online[each.id] === false);
	const offline = live.status === "reconnecting" || live.status === "closed";

	const share = async () => {
		const result = await live.share();
		if (result === "blocked") {
			toast.error("Screen capture is blocked", { description: "Allow it for this browser in your system settings." });
		} else if (result === "unsupported") {
			toast.error("This browser cannot share its screen");
		} else if (result === "failed") {
			toast.error("Sharing did not start", { description: "Try again, or pick another window." });
		}
	};

	const confirm = () => {
		if (!ask) return;
		setAsk(null);
		if (ask.kind === "remove") act.mutate({ do: "remove", userId: ask.id });
		else if (ask.kind === "end") act.mutate({ do: "end" });
		else act.mutate({ do: "leave" }, { onSuccess: () => void navigate({ to: "/parties" }) });
	};

	return (
		<div className="grid gap-6 lg:grid-cols-3">
			<div className="min-w-0 space-y-4 lg:col-span-2">
				{/* A picture already arriving outlasts a lost socket: it does not go through us. */}
				{offline && !live.media.local && !live.media.remote ? (
					<PartyStage room="reconnecting" />
				) : hostAway && !live.media.remote ? (
					<PartyStage room="host_away" />
				) : (
					<SharedStage media={live.media} />
				)}
				<p className="text-xs text-muted-foreground">
					{[room.title, room.visibility === "private" ? "Private" : "Public", room.locked ? "locked" : null]
						.filter(Boolean)
						.join(", ")}
					, {room.members.length} of {room.maxSize}
				</p>
				{room.joinCode ? (
					<p className="text-sm">
						Join code <strong data-testid="join-code" className="font-mono text-base tracking-widest">{room.joinCode}</strong>
					</p>
				) : null}
				<div className="flex flex-wrap gap-2">
					<Button
						variant="secondary"
						aria-pressed={!!media.mic}
						disabled={!media.mic && live.status !== "open"}
						onClick={media.mic ? live.quiet : live.talk}
					>
						{media.mic ? <Mic /> : <MicOff />}
						{media.mic ? "Voice on" : "Voice off"}
					</Button>
					{media.mic ? (
						<Button variant="secondary" aria-pressed={media.micMuted} onClick={live.toggleMic}>
							{media.micMuted ? "Unmute mic" : "Mute mic"}
						</Button>
					) : null}
					{host ? (
						<>
							{live.media.local ? (
								<Button variant="secondary" onClick={live.stopSharing}>
									Stop sharing
								</Button>
							) : screenCapture() ? (
								<Button disabled={live.status !== "open"} onClick={() => void share()}>
									Share screen
								</Button>
							) : null}
							<Button
								variant="secondary"
								aria-pressed={room.locked}
								disabled={act.isPending}
								onClick={() => act.mutate({ do: "update", changes: { locked: !room.locked } })}
							>
								{room.locked ? "Unlock" : "Lock"}
							</Button>
							<Button
								variant="secondary"
								onClick={() =>
									void navigator.clipboard.writeText(room.joinCode ?? "").then(
										() => toast.success("Code copied"),
										() => toast.error("Not copied", { description: "Select the code and copy it." }),
									)
								}
							>
								Copy join code
							</Button>
							<Button variant="secondary" disabled={act.isPending} onClick={() => act.mutate({ do: "rotate" })}>
								New code
							</Button>
							<Button variant="destructive" onClick={() => setAsk({ kind: "end" })}>
								End party
							</Button>
						</>
					) : (
						<Button variant="secondary" onClick={() => setAsk({ kind: "leave" })}>
							Leave
						</Button>
					)}
				</div>
				<Voices voices={media.voices} />
				<MicNotice problem={media.micProblem} />
				{live.self && media.muted.includes(live.self) ? (
					<p role="status" className="text-sm font-semibold">
						The host muted you. Nobody hears your microphone.
					</p>
				) : null}
				{unheard.length ? (
					<p role="status" className="text-sm font-semibold">
						Could not connect to {unheard.map(handle).join(", ")}. No relay server is available, so some networks
						cannot connect.
					</p>
				) : null}
				{host && !screenCapture() ? (
					<p className="text-sm text-muted-foreground">
						This browser cannot share its screen, as on phones. Host from a computer to share; chat works here.
					</p>
				) : null}
				<section aria-label="In the party">
					<h2 className="mb-3 text-xl">In the party</h2>
					<MemberList
						host={host}
						members={room.members.map((member) => ({
							name: member.handle,
							role: member.role === "host" ? "Host" : "Guest",
							voice: member.id === me ? !!media.mic : media.talking.includes(member.id),
							muted: media.muted.includes(member.id),
							speaking: speaking.includes(member.id) && !media.muted.includes(member.id),
							away: live.online[member.id] === false,
						}))}
						onMute={(handle, muted) => {
							const member = room.members.find((each) => each.handle === handle);
							if (member) act.mutate({ do: "mute", userId: member.id, muted });
						}}
						onRemove={(handle) => {
							const member = room.members.find((each) => each.handle === handle);
							if (member) setAsk({ kind: "remove", id: member.id, handle });
						}}
					/>
				</section>
			</div>
			<div className="min-w-0 space-y-6">
				<ChatPanel
					messages={live.messages.map((message) => ({
						id: message.id,
						from: message.kind === "system" ? null : (message.from ?? "someone"),
						text: message.body,
						time: time(message.createdAt),
					}))}
					onSend={live.say}
					unsent={live.unsent}
					onResend={live.resend}
					status={live.status === "open" ? undefined : "Not connected. Messages send when the connection returns."}
				/>
				{host ? (
					<>
						<Invites room={room} />
						<Settings room={room} />
					</>
				) : null}
			</div>
			<ConfirmDialog
				open={!!ask}
				onOpenChange={(open) => !open && setAsk(null)}
				title={ask?.kind === "remove" ? `Remove @${ask.handle}?` : ask?.kind === "end" ? "End the party?" : "Leave the party?"}
				confirmLabel={ask?.kind === "remove" ? "Remove" : ask?.kind === "end" ? "End party" : "Leave"}
				onConfirm={confirm}
			>
				{ask?.kind === "remove"
					? "They cannot rejoin this party."
					: ask?.kind === "end"
						? "Everyone leaves and the code stops working."
						: "Your seat is free for someone else."}
			</ConfirmDialog>
		</div>
	);
}

function Room({ room, onRemoved }: { room: PartyRoom; onRemoved: () => void }) {
	const live = useRoom(room, onRemoved);
	return <Lobby room={room} live={live} />;
}

export function PartyRoomPage({ id }: { id: string }) {
	const query = useQuery(partyQuery(id));
	// Being removed also makes the party unreadable: say which of the two it was.
	const [removedFrom, setRemovedFrom] = useState<string | null>(null);
	const gone = query.error instanceof ApiRequestError && query.error.status === 404;
	const party = query.data;
	// Before joining, the title's art heads the page.
	if (party && !party.member && !gone && removedFrom !== id) return <Door party={party} />;
	return (
		<Page>
			{removedFrom === id ? (
				<div className="max-w-xl space-y-4">
					<h1 className="text-3xl md:text-5xl">Party</h1>
					<PartyStage room="removed" />
					{back}
				</div>
			) : gone && party && !party.member ? (
				<StateBlock heading="h1" kind="info" label="Party" title="This party is no longer open" actions={back}>
					It has ended, or it is no longer open to you.
				</StateBlock>
			) : gone ? (
				<StateBlock heading="h1" kind="info" label="404" title="This party is not open to you" actions={back}>
					It may have ended, or you were removed. A private party needs its code.
				</StateBlock>
			) : party ? (
				<>
					<h1 className="mb-5 text-3xl break-words md:text-5xl">{party.name}</h1>
					{party.member ? <Room key={party.id} room={party} onRemoved={() => setRemovedFrom(id)} /> : null}
				</>
			) : query.isError ? (
				<StateBlock
					heading="h1"
					kind="error"
					label="Error"
					title="This did not load"
					actions={<Button onClick={() => void query.refetch()}>Try again</Button>}
				>
					{query.error.message}
				</StateBlock>
			) : (
				<RailSkeleton page label="Loading the party" />
			)}
		</Page>
	);
}
