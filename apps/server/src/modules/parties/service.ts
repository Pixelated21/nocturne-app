/** Watch parties (ARCHITECTURE.md sections 2, 4, 5.1 and 5.3). */
import { randomInt } from "node:crypto";

import type { Db } from "@nocturne/db";
import { notifications } from "@nocturne/db/schema/activity";
import { userProfile } from "@nocturne/db/schema/app";
import { titles } from "@nocturne/db/schema/catalog";
import { blocks, friendships } from "@nocturne/db/schema/friends";
import { parties, partyBans, partyMembers, partyMessages } from "@nocturne/db/schema/parties";
import { and, asc, desc, eq, inArray, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";

import { olderThan, pageOf } from "../../http/cursor";
import { artVersion, backdropUrl } from "../titles/service";
import { ApiError } from "../../http/errors";
import { createProfileService } from "../profile/service";
import { closeCodes } from "../../realtime/protocol";
import type { PartyHub, RoomStore, Seat } from "../../realtime/party-hub";
import type { PartyList, PartyMessage, PartySummary, PartyView, PartyVisibility } from "./types";

export const partyLifeMs = 12 * 3_600_000;
export const endedKeptMs = 7 * 86_400_000;

/** 32 characters, without the ones read as each other (I, O, 0, 1). */
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join("");

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Party = typeof parties.$inferSelect;
type Settings = { name: string; visibility: PartyVisibility; maxSize: number };

const notFound = () => new ApiError("NOT_FOUND", "Not found.");
/** Wrong, ended, banned and unreachable read alike. */
const badCode = () => new ApiError("NOT_FOUND", "No open party has that code.");

const realmOf = (kind: string) => (kind === "user" ? ("real" as const) : ("demo" as const));
const open = ne(parties.state, "ended");
/**
 * Whether a party is there for anyone to find. Demo sandboxes share a realm, so a
 * visitor's party is found by its code only, or one visitor's words reach the next.
 */
const findable = (party: Party, userId: string) =>
	party.visibility === "public" && (party.realm === "real" || party.hostId === userId);
const present = (partyId: string) => and(eq(partyMembers.partyId, partyId), isNull(partyMembers.leftAt));

function cleanName(name: string) {
	const clean = name.replaceAll("\u0000", "").trim();
	if (!clean) throw new ApiError("VALIDATION", "Give the party a name.", { fields: { name: "Give the party a name." } });
	return clean;
}

/** What the live room is told once a change is committed. */
export type LiveRoom = Pick<PartyHub, "message" | "changed" | "dismiss" | "ended" | "muted">;

const hostEnded = "The host ended the party.";
const hostGone = "The host did not come back, so the party ended.";

export function createParties({ db, now = Date.now, live }: { db: Db; now?: () => number; live?: () => LiveRoom }) {
	/** A line from Nocturne itself, stored in the same transaction as what it reports. */
	async function note(tx: Tx, partyId: string, body: string): Promise<PartyMessage> {
		const id = Bun.randomUUIDv7();
		const createdAt = new Date(now());
		await tx.insert(partyMessages).values({ id, partyId, kind: "system", body, clientId: id, createdAt });
		return { id, clientId: id, from: null, kind: "system", body, createdAt: createdAt.toISOString() };
	}

	const about = async (tx: Tx, partyId: string, userId: string, what: string) => {
		const [who] = await tx
			.select({ handle: userProfile.handle })
			.from(userProfile)
			.where(eq(userProfile.userId, userId));
		return note(tx, partyId, `@${who?.handle ?? "someone"} ${what}.`);
	};

	function announce(partyId: string, message: PartyMessage | null) {
		if (message) live?.().message(partyId, message);
	}

	const messageColumns = {
		id: partyMessages.id,
		clientId: partyMessages.clientId,
		from: userProfile.handle,
		kind: partyMessages.kind,
		body: partyMessages.body,
		createdAt: partyMessages.createdAt,
	};
	const sayable = ({ createdAt, ...row }: Omit<PartyMessage, "createdAt"> & { createdAt: Date }): PartyMessage => ({
		...row,
		createdAt: createdAt.toISOString(),
	});
	const messages = (partyId: string) =>
		db
			.select(messageColumns)
			.from(partyMessages)
			.leftJoin(userProfile, eq(userProfile.userId, partyMessages.userId))
			.$dynamic()
			.where(eq(partyMessages.partyId, partyId))
			.orderBy(desc(partyMessages.createdAt), desc(partyMessages.id));

	/** Ends an open party and says why. `false` when it had already ended. */
	async function close(tx: Tx, partyId: string, endReason: string, body: string) {
		const ended = await tx
			.update(parties)
			.set({ state: "ended", endedAt: new Date(now()), endReason })
			.where(and(eq(parties.id, partyId), open))
			.returning({ id: parties.id });
		return ended.length ? note(tx, partyId, body) : null;
	}

	function announceEnd(partyId: string, message: PartyMessage | null) {
		if (!message) return;
		announce(partyId, message);
		live?.().ended(partyId);
	}

	const profiles = createProfileService(db);
	const realm = async (userId: string) => realmOf((await profiles.ensure(userId)).kind);

	const blockedPeople = async (source: Db | Tx, userId: string) => {
		const rows = await source
			.select()
			.from(blocks)
			.where(or(eq(blocks.blockerId, userId), eq(blocks.blockedId, userId)));
		return rows.map((row) => (row.blockerId === userId ? row.blockedId : row.blockerId));
	};

	const membership = async (source: Db | Tx, partyId: string, userId: string) =>
		(
			await source
				.select()
				.from(partyMembers)
				.where(and(present(partyId), eq(partyMembers.userId, userId)))
		)[0];

	const seats = (source: Db | Tx, partyId: string) => source.$count(partyMembers, present(partyId));

	/** An invitation holds only while the two are still friends. A block removes both. */
	async function invited(source: Db | Tx, party: Party, userId: string) {
		const [userA, userB] = userId < party.hostId ? [userId, party.hostId] : [party.hostId, userId];
		const [row] = await source
			.select({ id: notifications.id })
			.from(notifications)
			.innerJoin(
				friendships,
				and(eq(friendships.userA, userA), eq(friendships.userB, userB), eq(friendships.status, "accepted")),
			)
			.where(
				and(
					eq(notifications.userId, userId),
					eq(notifications.partyId, party.id),
					eq(notifications.type, "party_invite"),
				),
			);
		return !!row;
	}

	/** Whether somebody outside the party may know that it is there. */
	async function mayEnter(source: Db | Tx, party: Party, userId: string) {
		if (party.state === "ended") return false;
		if ((await blockedPeople(source, userId)).includes(party.hostId)) return false;
		const banned = await source.$count(
			partyBans,
			and(eq(partyBans.partyId, party.id), eq(partyBans.userId, userId)),
		);
		return !banned;
	}

	/** Everything that changes a party takes its row first, so counts stay true. */
	const lock = async (tx: Tx, partyId: string) =>
		(await tx.select().from(parties).where(eq(parties.id, partyId)).for("update"))[0];

	const asHost = <T>(userId: string, partyId: string, work: (tx: Tx, party: Party) => Promise<T>) =>
		db.transaction(async (tx) => {
			const party = await lock(tx, partyId);
			if (!party || party.hostId !== userId) throw notFound();
			return work(tx, party);
		});

	const asOpenHost = <T>(userId: string, partyId: string, work: (tx: Tx, party: Party) => Promise<T>) =>
		asHost(userId, partyId, (tx, party) => {
			if (party.state === "ended") throw notFound();
			return work(tx, party);
		});

	const summaryColumns = {
		id: parties.id,
		createdAt: parties.createdAt,
		name: parties.name,
		host: userProfile.handle,
		title: titles.name,
		maxSize: parties.maxSize,
		locked: parties.locked,
		state: parties.state,
		members: sql<number>`(select count(*)::int from party_members m where m.party_id = ${parties}.id and m.left_at is null)`,
	};

	async function summaries(userId: string, where: ReturnType<typeof and>, limit: number) {
		return db
			.select({
				...summaryColumns,
				joined: sql<boolean>`exists (select 1 from party_members m where m.party_id = ${parties}.id and m.user_id = ${userId} and m.left_at is null)`,
			})
			.from(parties)
			.innerJoin(userProfile, eq(userProfile.userId, parties.hostId))
			.leftJoin(titles, eq(titles.id, parties.titleId))
			.where(where)
			.orderBy(desc(parties.createdAt), desc(parties.id))
			.limit(limit);
	}

	const summary = ({ createdAt: _, ...row }: Awaited<ReturnType<typeof summaries>>[number]): PartySummary => row;

	return {
		async list(userId: string, { cursor, limit = 24 }: { cursor?: string; limit?: number }): Promise<PartyList> {
			const mineOnly = await realm(userId);
			const hidden = await blockedPeople(db, userId);
			const reachable = and(open, eq(parties.realm, mineOnly));
			const joinedIds = db
				.select({ id: partyMembers.partyId })
				.from(partyMembers)
				.where(and(eq(partyMembers.userId, userId), isNull(partyMembers.leftAt)));
			const mine = await summaries(userId, and(reachable, inArray(parties.id, joinedIds)), 50);
			const banned = db.select({ id: partyBans.partyId }).from(partyBans).where(eq(partyBans.userId, userId));
			const found = await summaries(
				userId,
				and(
					reachable,
					eq(parties.visibility, "public"),
					mineOnly === "demo" ? eq(parties.hostId, userId) : undefined,
					notInArray(parties.id, banned),
					hidden.length ? notInArray(parties.hostId, hidden) : undefined,
					olderThan(cursor, parties.createdAt, parties.id),
				),
				limit + 1,
			);
			const { rows, nextCursor } = pageOf(found, limit);
			return { mine: mine.map(summary), items: rows.map(summary), nextCursor };
		},

		async create(userId: string, { titleId, ...settings }: Settings & { titleId?: string }) {
			const name = cleanName(settings.name);
			const mine = await realm(userId);
			return db.transaction(async (tx) => {
				await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`party-host:${userId}`}))`);
				if (await tx.$count(parties, and(eq(parties.hostId, userId), open))) {
					throw new ApiError("CONFLICT", "You already host a party. End it first.");
				}
				if (titleId && !(await tx.$count(titles, eq(titles.id, titleId)))) throw notFound();
				const id = Bun.randomUUIDv7();
				const createdAt = new Date(now());
				await tx.insert(parties).values({
					...settings,
					id,
					name,
					titleId,
					hostId: userId,
					realm: mine,
					joinCode: newCode(),
					createdAt,
				});
				await tx.insert(partyMembers).values({ partyId: id, userId, role: "host", joinedAt: createdAt });
				return { id };
			});
		},

		/** By code for any open party; by id for a public one, or one the caller was invited to. */
		async join(userId: string, by: { code: string } | { partyId: string }) {
			const mine = await realm(userId);
			const refuse = "code" in by ? badCode : notFound;
			const code = "code" in by ? by.code.toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
			const joined = await db.transaction(async (tx) => {
				const [party] = await tx
					.select()
					.from(parties)
					.where(
						and(
							"code" in by ? eq(parties.joinCode, code) : eq(parties.id, by.partyId),
							eq(parties.realm, mine),
							open,
						),
					)
					.for("update");
				if (!party || !(await mayEnter(tx, party, userId))) throw refuse();
				if (await membership(tx, party.id, userId)) return { id: party.id, message: null };
				if ("partyId" in by && !findable(party, userId) && !(await invited(tx, party, userId))) {
					throw refuse();
				}
				if (party.locked) throw new ApiError("PARTY_LOCKED", "The host has locked this party.");
				if ((await seats(tx, party.id)) >= party.maxSize) throw new ApiError("PARTY_FULL", "This party is full.");
				const joinedAt = new Date(now());
				await tx
					.insert(partyMembers)
					.values({ partyId: party.id, userId, role: "guest", joinedAt })
					.onConflictDoUpdate({
						target: [partyMembers.partyId, partyMembers.userId],
						set: { joinedAt, leftAt: null },
					});
				return { id: party.id, message: await about(tx, party.id, userId, "joined") };
			});
			announce(joined.id, joined.message);
			return { id: joined.id };
		},

		async get(userId: string, partyId: string): Promise<PartyView> {
			const mine = await realm(userId);
			const [party] = await db
				.select()
				.from(parties)
				.where(and(eq(parties.id, partyId), eq(parties.realm, mine)));
			if (!party) throw notFound();
			const member = await membership(db, partyId, userId);
			if (!member) {
				if (!(await mayEnter(db, party, userId))) throw notFound();
				const asked = await invited(db, party, userId);
				if (!findable(party, userId) && !asked) throw notFound();
				const [row] = await summaries(userId, eq(parties.id, partyId), 1);
				if (!row) throw notFound();
				const { joined: _, ...card } = summary(row);
				const [art] = party.titleId
					? await db
							.select({ source: titles.source, path: titles.backdropPath, version: titles.artVersion })
							.from(titles)
							.where(eq(titles.id, party.titleId))
					: [];
				// A row cached before textless art was chosen may carry lettering.
				const backdrop =
					art && (art.source === "fixture" || art.version >= artVersion) ? backdropUrl(art.source, art.path) : null;
				return { ...card, member: false, invited: asked, backdrop };
			}
			const members = await db
				.select({ id: partyMembers.userId, handle: userProfile.handle, role: partyMembers.role })
				.from(partyMembers)
				.innerJoin(userProfile, eq(userProfile.userId, partyMembers.userId))
				.where(present(partyId))
				.orderBy(asc(partyMembers.joinedAt), asc(partyMembers.userId));
			const recent = await messages(partyId).limit(50);
			const [title] = party.titleId
				? await db.select({ name: titles.name }).from(titles).where(eq(titles.id, party.titleId))
				: [];
			const { id, name, visibility, locked, maxSize, state } = party;
			return {
				member: true,
				id,
				name,
				visibility,
				locked,
				maxSize,
				state,
				title: title?.name ?? null,
				role: member.role,
				joinCode: member.role === "host" && state !== "ended" ? party.joinCode : null,
				members,
				messages: recent.reverse().map(sayable),
			};
		},

		async update(userId: string, partyId: string, changes: Partial<Settings> & { locked?: boolean }) {
			await asOpenHost(userId, partyId, async (tx) => {
				if (changes.maxSize !== undefined && changes.maxSize < (await seats(tx, partyId))) {
					throw new ApiError("CONFLICT", "More people than that are already here.");
				}
				const name = changes.name === undefined ? undefined : cleanName(changes.name);
				const set = { ...changes, name };
				if (Object.values(set).some((value) => value !== undefined)) {
					await tx.update(parties).set(set).where(eq(parties.id, partyId));
				}
			});
			live?.().changed(partyId);
			return { id: partyId };
		},

		async start(userId: string, partyId: string) {
			await asOpenHost(userId, partyId, async (tx) => {
				await tx.update(parties).set({ state: "live" }).where(eq(parties.id, partyId));
			});
			live?.().changed(partyId);
			return { id: partyId };
		},

		/** Ending twice changes nothing. */
		async end(userId: string, partyId: string) {
			announceEnd(partyId, await asHost(userId, partyId, (tx) => close(tx, partyId, "host_ended", hostEnded)));
			return { id: partyId };
		},

		async rotateCode(userId: string, partyId: string) {
			const joinCode = newCode();
			await asOpenHost(userId, partyId, async (tx) => {
				await tx.update(parties).set({ joinCode }).where(eq(parties.id, partyId));
			});
			return { joinCode };
		},

		async leave(userId: string, partyId: string) {
			const message = await db.transaction(async (tx) => {
				const party = await lock(tx, partyId);
				if (!party || !(await membership(tx, partyId, userId))) throw notFound();
				if (party.hostId === userId) throw new ApiError("CONFLICT", "You are the host. End the party instead.");
				await tx
					.update(partyMembers)
					.set({ leftAt: new Date(now()) })
					.where(and(present(partyId), eq(partyMembers.userId, userId)));
				return party.state === "ended" ? null : about(tx, partyId, userId, "left");
			});
			live?.().dismiss(partyId, userId, 1000);
			announce(partyId, message);
			return { id: partyId };
		},

		/** Removes and bans, whether or not they have already left. */
		async remove(userId: string, partyId: string, target: string) {
			const message = await asOpenHost(userId, partyId, async (tx) => {
				if (target === userId) throw new ApiError("CONFLICT", "You are the host. End the party instead.");
				const was = await tx.$count(
					partyMembers,
					and(eq(partyMembers.partyId, partyId), eq(partyMembers.userId, target)),
				);
				if (!was) throw notFound();
				const banned = await tx
					.insert(partyBans)
					.values({ partyId, userId: target })
					.onConflictDoNothing()
					.returning();
				await tx
					.update(partyMembers)
					.set({ leftAt: new Date(now()) })
					.where(and(present(partyId), eq(partyMembers.userId, target)));
				await tx
					.delete(notifications)
					.where(and(eq(notifications.partyId, partyId), eq(notifications.userId, target)));
				return banned.length ? about(tx, partyId, target, "was removed") : null;
			});
			live?.().dismiss(partyId, target, closeCodes.removed);
			announce(partyId, message);
			return { id: partyId };
		},

		/** A block by a host also puts that person out of the host's open party. */
		async removeBlocked(hostId: string, target: string) {
			const [party] = await db
				.select({ id: parties.id })
				.from(parties)
				.where(and(eq(parties.hostId, hostId), open));
			if (party && (await membership(db, party.id, target))) await this.remove(hostId, party.id, target);
		},

		/** Kept on the membership row, so neither a reload nor rejoining undoes it. */
		async mute(userId: string, partyId: string, target: string, muted: boolean) {
			await asOpenHost(userId, partyId, async (tx) => {
				if (target === userId) throw new ApiError("CONFLICT", "Use your own mute button.");
				const changed = await tx
					.update(partyMembers)
					.set({ muted })
					.where(and(present(partyId), eq(partyMembers.userId, target)))
					.returning({ id: partyMembers.userId });
				if (!changed.length) throw notFound();
			});
			live?.().muted(partyId, target, muted);
			return { id: partyId };
		},

		/** Who may be given ICE servers, and how (section 10). */
		async relayAccess(userId: string, partyId: string) {
			await this.admit(userId, partyId);
			const [party] = await db
				.select({ state: parties.state, visibility: parties.visibility })
				.from(parties)
				.where(eq(parties.id, partyId));
			return { live: party?.state === "live", forceRelay: party?.visibility === "public" };
		},

		/** Friends only, and each is told once per party. */
		invite: (userId: string, partyId: string, target: string) =>
			asOpenHost(userId, partyId, async (tx) => {
				const [userA, userB] = userId < target ? [userId, target] : [target, userId];
				const friends = await tx.$count(
					friendships,
					and(eq(friendships.userA, userA), eq(friendships.userB, userB), eq(friendships.status, "accepted")),
				);
				if (!friends || (await blockedPeople(tx, userId)).includes(target)) throw notFound();
				const banned = await tx.$count(
					partyBans,
					and(eq(partyBans.partyId, partyId), eq(partyBans.userId, target)),
				);
				if (banned) throw new ApiError("CONFLICT", "You removed this person from the party.");
				if (await membership(tx, partyId, target)) return { sent: false };
				const added = await tx
					.insert(notifications)
					.values({
						id: Bun.randomUUIDv7(),
						userId: target,
						type: "party_invite",
						actorId: userId,
						partyId,
						dedupeKey: `party_invite:${partyId}`,
						createdAt: new Date(now()),
					})
					.onConflictDoNothing()
					.returning({ id: notifications.id });
				return { sent: added.length > 0 };
			}),

		/** Ends parties older than 12 hours and deletes those ended a week ago, with all they hold. */
		async retain() {
			const at = now();
			const old = await db
				.select({ id: parties.id })
				.from(parties)
				.where(and(open, lte(parties.createdAt, new Date(at - partyLifeMs))));
			for (const { id } of old) {
				announceEnd(id, await db.transaction((tx) => close(tx, id, "expired", "This party reached 12 hours and ended.")));
			}
			await db
				.delete(parties)
				.where(and(eq(parties.state, "ended"), lte(parties.endedAt, new Date(at - endedKeptMs))));
		},

		/** What the hub needs, apart from the session check it is given. */
		room(userOf: (headers: Headers) => Promise<string | null>): RoomStore {
			return {
				async refusal({ partyId, userId, headers }: Seat) {
					if ((await userOf(headers)) !== userId) return closeCodes.sessionEnded;
					const [party] = await db.select({ state: parties.state }).from(parties).where(eq(parties.id, partyId));
					if (!party || party.state === "ended") return closeCodes.ended;
					return (await membership(db, partyId, userId)) ? null : closeCodes.removed;
				},
				async snapshot(partyId) {
					const [party] = await db.select().from(parties).where(eq(parties.id, partyId));
					if (!party) return { state: "ended", memberIds: [], mutedIds: [], lastMessageId: null };
					const members = await db
						.select({ id: partyMembers.userId, muted: partyMembers.muted })
						.from(partyMembers)
						.where(present(partyId));
					const [last] = await messages(partyId).limit(1);
					return {
						state: party.state,
						memberIds: members.map((member) => member.id),
						mutedIds: members.filter((member) => member.muted).map((member) => member.id),
						lastMessageId: last?.id ?? null,
					};
				},
				async say({ partyId, userId }, clientId, body) {
					const added = await db
						.insert(partyMessages)
						.values({
							id: Bun.randomUUIDv7(),
							partyId,
							userId,
							kind: "user",
							body,
							clientId,
							createdAt: new Date(now()),
						})
						.onConflictDoNothing()
						.returning({ id: partyMessages.id });
					const [row] = await db
						.select(messageColumns)
						.from(partyMessages)
						.leftJoin(userProfile, eq(userProfile.userId, partyMessages.userId))
						.where(
							and(
								eq(partyMessages.partyId, partyId),
								eq(partyMessages.userId, userId),
								eq(partyMessages.clientId, clientId),
							),
						);
					if (!row) throw new Error("the stored message is gone");
					return { message: sayable(row), fresh: added.length > 0 };
				},
				async abandon(partyId) {
					announceEnd(partyId, await db.transaction((tx) => close(tx, partyId, "host_left", hostGone)));
				},
				async goLive(partyId) {
					await db.update(parties).set({ state: "live" }).where(and(eq(parties.id, partyId), open));
				},
				async openParties() {
					return (await db.select({ id: parties.id }).from(parties).where(open)).map((party) => party.id);
				},
			};
		},

		/** Why this person may not open the party's socket, or nothing (section 5.2). */
		async admit(userId: string, partyId: string) {
			const [party] = await db.select().from(parties).where(eq(parties.id, partyId));
			// An ended party's members are still its members; strangers learn nothing.
			if (!party || !(await membership(db, partyId, userId))) throw notFound();
			if (party.state === "ended") throw new ApiError("PARTY_ENDED", "This party has ended.");
			return { host: party.hostId === userId };
		},
	};
}

export type PartiesService = ReturnType<typeof createParties>;
