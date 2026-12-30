/** Lists and sharing (ARCHITECTURE.md sections 4, 5.1 and 7). */
import type { Db } from "@nocturne/db";
import { userProfile } from "@nocturne/db/schema/app";
import { listItems, lists, titles } from "@nocturne/db/schema/catalog";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { randomBytes } from "node:crypto";

import { ApiError } from "../../http/errors";
import { record } from "../activity/record";
import { createProfileService } from "../profile/service";
import { posterUrl } from "../titles/service";
import type { ListDetail, ListItem, ListSummary, SharedList } from "./types";

export const maxLists = 100;
export const maxItems = 200;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Dependencies = { db: Db; now?: () => number };
export type ListInput = { name?: string; description?: string };

const notFound = () => new ApiError("NOT_FOUND", "Not found.");

/** Postgres text cannot hold NUL. */
const clean = (value: string) => value.replaceAll("\u0000", "").replaceAll("\r\n", "\n").trim();

function cleanName(value: string) {
	const name = clean(value);
	if (name) return name;
	throw new ApiError("VALIDATION", "Check the highlighted fields.", {
		fields: { name: "Give the list a name." },
	});
}

export function createLists({ db, now = Date.now }: Dependencies) {
	const profiles = createProfileService(db);

	const owned = (userId: string, listId: string) =>
		and(eq(lists.id, listId), eq(lists.userId, userId));

	const itemsOf = async (listId: string): Promise<ListItem[]> => {
		const rows = await db
			.select({ title: titles })
			.from(listItems)
			.innerJoin(titles, eq(titles.id, listItems.titleId))
			.where(eq(listItems.listId, listId))
			.orderBy(asc(listItems.position), asc(listItems.titleId));
		return rows.map(({ title }) => ({
			titleId: title.id,
			mediaType: title.mediaType,
			tmdbId: title.externalId,
			name: title.name,
			poster: posterUrl(title),
			releaseDate: title.releaseDate,
			unavailable: title.purgedAt !== null,
		}));
	};

	async function get(userId: string, listId: string): Promise<ListDetail> {
		const [list] = await db.select().from(lists).where(owned(userId, listId));
		if (!list) throw notFound();
		const { id, name, description, shareToken } = list;
		return { id, name, description, shareToken, items: await itemsOf(id) };
	}

	/** Item changes to one list take turns on its row. Somebody else's list is not found. */
	const locked = (
		userId: string,
		listId: string,
		work: (tx: Tx, current: { titleId: string; position: number }[]) => Promise<void>,
	) =>
		db.transaction(async (tx) => {
			const [list] = await tx
				.select({ id: lists.id })
				.from(lists)
				.where(owned(userId, listId))
				.for("update");
			if (!list) throw notFound();
			const current = await tx
				.select({ titleId: listItems.titleId, position: listItems.position })
				.from(listItems)
				.where(eq(listItems.listId, listId));
			await work(tx, current);
			await tx.update(lists).set({ updatedAt: new Date(now()) }).where(eq(lists.id, listId));
		});

	const item = (listId: string, titleId: string) =>
		and(eq(listItems.listId, listId), eq(listItems.titleId, titleId));

	return {
		get,

		async all(userId: string, titleId?: string): Promise<{ items: ListSummary[] }> {
			const has = titleId
				? sql<boolean>`coalesce(bool_or(${listItems.titleId} = ${titleId}), false)`
				: sql<boolean>`false`;
			const rows = await db
				.select({
					id: lists.id,
					name: lists.name,
					shareToken: lists.shareToken,
					count: sql<number>`count(${listItems.titleId})::int`,
					hasTitle: has,
				})
				.from(lists)
				.leftJoin(listItems, eq(listItems.listId, lists.id))
				.where(eq(lists.userId, userId))
				.groupBy(lists.id)
				.orderBy(asc(lists.createdAt), asc(lists.id));
			const ranked = db
				.select({
					listId: listItems.listId,
					source: titles.source,
					posterPath: titles.posterPath,
					place: sql<number>`row_number() over (partition by ${listItems.listId} order by ${listItems.position}, ${listItems.titleId})`.as(
						"place",
					),
				})
				.from(listItems)
				.innerJoin(lists, eq(lists.id, listItems.listId))
				.innerJoin(titles, eq(titles.id, listItems.titleId))
				.where(eq(lists.userId, userId))
				.as("ranked");
			const first = await db.select().from(ranked).where(lte(ranked.place, 4)).orderBy(asc(ranked.place));
			const posters = new Map<string, (string | null)[]>();
			for (const row of first) {
				posters.set(row.listId, [...(posters.get(row.listId) ?? []), posterUrl(row)]);
			}
			return {
				items: rows.map(({ shareToken, ...row }) => ({
					...row,
					shared: shareToken !== null,
					posters: posters.get(row.id) ?? [],
				})),
			};
		},

		async create(userId: string, input: { name: string; description?: string }) {
			const name = cleanName(input.name);
			await profiles.ensure(userId);
			const id = Bun.randomUUIDv7();
			await db.transaction(async (tx) => {
				// Two creations by one person take turns, so the cap holds.
				await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lists:${userId}`}))`);
				const total = await tx.$count(lists, eq(lists.userId, userId));
				if (total >= maxLists) {
					throw new ApiError("CONFLICT", `You can keep ${maxLists} lists. Delete one first.`);
				}
				const at = new Date(now());
				await tx.insert(lists).values({
					id,
					userId,
					name,
					description: clean(input.description ?? ""),
					createdAt: at,
					updatedAt: at,
				});
				await record(tx, { userId, type: "list", listId: id }, now());
			});
			return get(userId, id);
		},

		async update(userId: string, listId: string, input: ListInput) {
			const [updated] = await db
				.update(lists)
				.set({
					...(input.name !== undefined && { name: cleanName(input.name) }),
					...(input.description !== undefined && { description: clean(input.description) }),
					updatedAt: new Date(now()),
				})
				.where(owned(userId, listId))
				.returning({ id: lists.id });
			if (!updated) throw notFound();
			return get(userId, listId);
		},

		async remove(userId: string, listId: string) {
			const deleted = await db.delete(lists).where(owned(userId, listId)).returning({ id: lists.id });
			if (!deleted.length) throw notFound();
			return { deleted: true };
		},

		/** Adding what is already there changes nothing. New titles go to the end. */
		async addItem(userId: string, listId: string, titleId: string) {
			await locked(userId, listId, async (tx, current) => {
				if (current.some((row) => row.titleId === titleId)) return;
				const [title] = await tx.select({ id: titles.id }).from(titles).where(eq(titles.id, titleId));
				if (!title) throw notFound();
				if (current.length >= maxItems) {
					throw new ApiError("CONFLICT", `A list holds ${maxItems} titles.`);
				}
				const position = Math.max(0, ...current.map((row) => row.position)) + 1;
				await tx.insert(listItems).values({ listId, titleId, position, addedAt: new Date(now()) });
			});
			return get(userId, listId);
		},

		async removeItem(userId: string, listId: string, titleId: string) {
			await locked(userId, listId, async (tx) => {
				await tx.delete(listItems).where(item(listId, titleId));
			});
			return get(userId, listId);
		},

		/** The full order, or nothing: a screen that is behind gets 409 and reloads. */
		async reorder(userId: string, listId: string, titleIds: string[]) {
			await locked(userId, listId, async (tx, current) => {
				const wanted = new Set(titleIds);
				if (
					wanted.size !== titleIds.length ||
					titleIds.length !== current.length ||
					!current.every((row) => wanted.has(row.titleId))
				) {
					throw new ApiError("CONFLICT", "This list changed somewhere else.");
				}
				for (const [index, titleId] of titleIds.entries()) {
					await tx.update(listItems).set({ position: index + 1 }).where(item(listId, titleId));
				}
			});
			return get(userId, listId);
		},

		/** Keeps the link there is; a new one only after it was turned off. */
		async share(userId: string, listId: string) {
			const token = randomBytes(16).toString("base64url");
			await db
				.update(lists)
				.set({ shareToken: sql`coalesce(${lists.shareToken}, ${token})` })
				.where(owned(userId, listId));
			return get(userId, listId);
		},

		async unshare(userId: string, listId: string) {
			await db.update(lists).set({ shareToken: null }).where(owned(userId, listId));
			return get(userId, listId);
		},

		/**
		 * A real account's link opens for anyone; a demo sandbox's only for itself,
		 * and a sandbox opens no one else's.
		 */
		async shared(viewerId: string | null, token: string): Promise<SharedList> {
			const [row] = await db
				.select({ list: lists, handle: userProfile.handle, kind: userProfile.kind })
				.from(lists)
				.innerJoin(userProfile, eq(userProfile.userId, lists.userId))
				.where(eq(lists.shareToken, token));
			if (!row) throw notFound();
			if (row.list.userId !== viewerId) {
				const [viewer] = viewerId
					? await db.select({ kind: userProfile.kind }).from(userProfile).where(eq(userProfile.userId, viewerId))
					: [];
				if (row.kind !== "user" || viewer?.kind === "demo") throw notFound();
			}
			const { id, name, description } = row.list;
			return { handle: row.handle, name, description, items: await itemsOf(id) };
		},
	};
}

export type ListsService = ReturnType<typeof createLists>;
