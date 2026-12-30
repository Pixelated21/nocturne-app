export type Person = { id: string; handle: string };

/** How the person looks to the caller. A block by them is never said: they are not found. */
export type Relation = "self" | "none" | "outgoing" | "incoming" | "friends" | "blocked";

export type FoundPerson = Person & { relation: Relation };

export type LibrarySummary = {
	all: number;
	want: number;
	watching: number;
	completed: number;
	on_hold: number;
	dropped: number;
};

export type PersonCard = FoundPerson & { library: LibrarySummary | null };

export type Friends = { items: Person[]; blocked: Person[] };
export type FriendRequests = { incoming: Person[]; outgoing: Person[] };
