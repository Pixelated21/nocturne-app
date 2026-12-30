export type PartyState = "lobby" | "live" | "ended";
export type PartyVisibility = "public" | "private";

export type PartySummary = {
	id: string;
	name: string;
	host: string;
	title: string | null;
	members: number;
	maxSize: number;
	locked: boolean;
	state: PartyState;
	/** Whether the caller is in it now. */
	joined: boolean;
};

export type PartyList = {
	/** The caller's own open parties, private ones included. */
	mine: PartySummary[];
	items: PartySummary[];
	nextCursor: string | null;
};

export type PartyMessage = {
	id: string;
	/** The sender's own id for it, so a repeat is stored once. */
	clientId: string;
	/** Null for a deleted account. */
	from: string | null;
	kind: "user" | "system";
	body: string;
	createdAt: string;
};

export type PartyRoom = {
	member: true;
	id: string;
	name: string;
	visibility: PartyVisibility;
	locked: boolean;
	maxSize: number;
	state: PartyState;
	title: string | null;
	role: "host" | "guest";
	/** For the host of an open party only. */
	joinCode: string | null;
	members: { id: string; handle: string; role: "host" | "guest" }[];
	messages: PartyMessage[];
};

/** What somebody outside may learn: a public party, or one they were invited to. */
export type PartyDoor = Omit<PartySummary, "joined"> & { member: false; invited: boolean; backdrop: string | null };

export type PartyView = PartyRoom | PartyDoor;
