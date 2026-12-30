/**
 * Title, season and provider pages: stored in Postgres for 24 hours, served stale
 * while they refresh, and never older than 170 days (ARCHITECTURE.md section 6.3).
 */
import type { Db } from "@nocturne/db";
import { activityEvents } from "@nocturne/db/schema/activity";
import {
	episodes,
	listItems,
	providerFetches,
	reviews,
	seasons,
	titleProviders,
	titles,
	userTitles,
} from "@nocturne/db/schema/catalog";
import { importItems } from "@nocturne/db/schema/imports";
import { parties } from "@nocturne/db/schema/parties";
import { and, asc, eq, isNotNull, lte, or, sql } from "drizzle-orm";

import { ApiError, describeForLog } from "../../http/errors";
import type { MediaType } from "../catalog/types";
import type { ProvidersView, SeasonView, TitleDetails, TitleSource, TitleView } from "./types";

const day = 86_400_000;
const freshFor = day;
/** The daily job starts refreshing or deleting here. */
const refreshAfter = 150 * day;
/** TMDB allows six months. Nothing this old is kept or shown. */
const clearAfter = 170 * day;
const images = "https://image.tmdb.org/t/p/w342";

export const posterUrl = (row: { source: "tmdb" | "fixture"; posterPath: string | null }) =>
	row.posterPath && row.source === "tmdb" ? `${images}${row.posterPath}` : row.posterPath;
/** The version of the artwork rules a stored row was chosen under. */
export const artVersion = 1;
/** A 1280-wide backdrop. The web app derives the other widths from it. */
export const backdropUrl = (source: "tmdb" | "fixture", path: string | null) =>
	path && source === "tmdb" ? `https://image.tmdb.org/t/p/w1280${path}` : path;

/** Tables of user data that point at a title. A test fails when one is missing. */
export const titleReferences = [
	"activity_events",
	"import_items",
	"list_items",
	"parties",
	"reviews",
	"user_titles",
];
const referenced = sql`(exists (select 1 from ${userTitles} where ${userTitles.titleId} = ${titles.id})
	or exists (select 1 from ${reviews} where ${reviews.titleId} = ${titles.id})
	or exists (select 1 from ${listItems} where ${listItems.titleId} = ${titles.id})
	or exists (select 1 from ${activityEvents} where ${activityEvents.titleId} = ${titles.id})
	or exists (select 1 from ${importItems} where ${importItems.titleId} = ${titles.id})
	or exists (select 1 from ${parties} where ${parties.titleId} = ${titles.id}))`;

const cleared = {
	name: "",
	originalName: "",
	overview: "",
	posterPath: null,
	backdropPath: null,
	stillPath: null,
	releaseDate: null,
	runtimeMin: null,
	genres: [],
	isAnime: false,
	seasonCount: null,
	episodeCount: null,
	upstreamStatus: null,
};

type Row = typeof titles.$inferSelect;

type Dependencies = {
	db: Db;
	source: TitleSource;
	now?: () => number;
	log: (entry: Record<string, unknown>) => void;
};

export function createTitles({ db, source, now = Date.now, log }: Dependencies) {
	const running = new Map<string, Promise<unknown>>();
	const background = new Set<Promise<unknown>>();

	/** Identical work already running is shared, so ten first views fetch once. */
	function once<T>(key: string, work: () => Promise<T>): Promise<T> {
		const active = running.get(key);
		if (active) return active as Promise<T>;
		const started = work().finally(() => running.delete(key));
		running.set(key, started);
		return started;
	}

	/** Refreshes behind a response. The stored rows stay if it fails. */
	function later(key: string, work: () => Promise<unknown>) {
		const task = once(key, work)
			.catch((error) => log({ level: "warn", job: "refresh", error: describeForLog(error) }))
			.finally(() => background.delete(task));
		background.add(task);
	}

	const age = (at: Date) => now() - at.getTime();
	const today = () => new Date(now()).toISOString().slice(0, 10);

	const find = async (mediaType: MediaType, externalId: number) => {
		const [row] = await db
			.select()
			.from(titles)
			.where(
				and(
					eq(titles.source, source.source),
					eq(titles.mediaType, mediaType),
					eq(titles.externalId, externalId),
				),
			);
		return row;
	};

	async function save({ seasons: list, ...details }: TitleDetails) {
		const values = { ...details, artVersion, refreshedAt: new Date(now()), purgedAt: null };
		return db.transaction(async (tx) => {
			const [row] = await tx
				.insert(titles)
				.values({ id: Bun.randomUUIDv7(), source: source.source, ...values })
				.onConflictDoUpdate({
					target: [titles.source, titles.mediaType, titles.externalId],
					set: values,
				})
				.returning();
			const id = (row as Row).id;
			for (const season of list) {
				await tx
					.insert(seasons)
					.values({ titleId: id, ...season })
					.onConflictDoUpdate({
						target: [seasons.titleId, seasons.number],
						set: season,
					});
			}
			const kept = list.map((season) => season.number);
			await tx
				.delete(seasons)
				.where(
					and(
						eq(seasons.titleId, id),
						kept.length ? sql`${seasons.number} not in ${kept}` : undefined,
					),
				);
			return row as Row;
		});
	}

	const fetchTitle = (mediaType: MediaType, externalId: number) =>
		once(`title:${mediaType}:${externalId}`, async () =>
			save(await source.title(mediaType, externalId)),
		);

	/** The stored title, fetched or refreshed as its age requires. */
	async function load(mediaType: MediaType, externalId: number): Promise<Row> {
		const row = await find(mediaType, externalId);
		if (!row) return fetchTitle(mediaType, externalId);
		if (row.purgedAt || age(row.refreshedAt) >= clearAfter) {
			try {
				return await fetchTitle(mediaType, externalId);
			} catch (error) {
				log({ level: "warn", job: "restore", error: describeForLog(error) });
				return {
					...row,
					...cleared,
					purgedAt: row.purgedAt ?? new Date(now()),
				};
			}
		}
		if (row.artVersion < artVersion && row.source === "tmdb") {
			try {
				return await fetchTitle(mediaType, externalId);
			} catch (error) {
				log({ level: "warn", job: "artwork", error: describeForLog(error) });
				// Unchecked artwork may carry lettering, so it is not shown.
				return { ...row, backdropPath: null, stillPath: null };
			}
		}
		if (age(row.refreshedAt) >= freshFor) {
			later(`title:${mediaType}:${externalId}`, async () =>
				save(await source.title(mediaType, externalId)),
			);
		}
		return row;
	}

	const seasonList = (titleId: string) =>
		db.select().from(seasons).where(eq(seasons.titleId, titleId)).orderBy(asc(seasons.number));

	async function view(row: Row): Promise<TitleView> {
		const unavailable = row.purgedAt !== null;
		const list = unavailable ? [] : await seasonList(row.id);
		return {
			id: row.id,
			source: row.source,
			mediaType: row.mediaType,
			tmdbId: row.externalId,
			unavailable,
			isAnime: row.isAnime,
			name: row.name,
			originalName: row.originalName,
			overview: row.overview,
			poster: posterUrl(row),
			backdrop: backdropUrl(row.source, row.backdropPath),
			still: backdropUrl(row.source, row.stillPath),
			releaseDate: row.releaseDate,
			runtime: row.runtimeMin,
			genres: row.genres,
			status: row.upstreamStatus,
			seasonCount: row.seasonCount,
			episodeCount: row.episodeCount,
			seasons: list.map(({ number, name, episodeCount, airDate }) => ({
				number,
				name,
				episodeCount,
				airDate,
			})),
		};
	}

	async function saveSeason(titleId: string, externalId: number, number: number) {
		const list = await source.season(externalId, number);
		await db.transaction(async (tx) => {
			// The row lock makes two servers refreshing one season take turns.
			await tx
				.update(seasons)
				.set({ refreshedAt: new Date(now()) })
				.where(and(eq(seasons.titleId, titleId), eq(seasons.number, number)));
			await tx
				.delete(episodes)
				.where(and(eq(episodes.titleId, titleId), eq(episodes.seasonNumber, number)));
			if (list.length) {
				await tx.insert(episodes).values(
					list.map((episode) => ({
						titleId,
						seasonNumber: number,
						...episode,
					})),
				);
			}
		});
	}

	async function saveProviders(row: Row, region: string) {
		const { link, providers } = await source.providers(row.mediaType, row.externalId, region);
		const fetchedAt = new Date(now());
		await db.transaction(async (tx) => {
			await tx
				.insert(providerFetches)
				.values({ titleId: row.id, region, fetchedAt })
				.onConflictDoUpdate({
					target: [providerFetches.titleId, providerFetches.region],
					set: { fetchedAt },
				});
			await tx
				.delete(titleProviders)
				.where(and(eq(titleProviders.titleId, row.id), eq(titleProviders.region, region)));
			if (providers.length) {
				await tx.insert(titleProviders).values(
					providers.map((p) => ({
						...p,
						titleId: row.id,
						region,
						tmdbLink: link,
						fetchedAt,
					})),
				);
			}
		});
	}

	/** Deletes the cached rows under a title. Tracking is not one of them. */
	async function dropCache(titleId: string) {
		await db.delete(seasons).where(eq(seasons.titleId, titleId));
		await db.delete(titleProviders).where(eq(titleProviders.titleId, titleId));
		await db.delete(providerFetches).where(eq(providerFetches.titleId, titleId));
	}

	async function clear(titleId: string) {
		await dropCache(titleId);
		await db
			.update(titles)
			.set({ ...cleared, purgedAt: new Date(now()) })
			.where(eq(titles.id, titleId));
	}

	const fromTmdb = eq(titles.source, "tmdb");

	return {
		/** Which catalogue the stored rows come from. */
		source: source.source,

		/** Resolves once every background refresh has finished. */
		async settled() {
			await Promise.all(background);
		},

		async title(mediaType: MediaType, externalId: number): Promise<TitleView> {
			return view(await load(mediaType, externalId));
		},

		async season(externalId: number, number: number): Promise<SeasonView> {
			const title = await load("tv", externalId);
			if (title.purgedAt) return { number, name: "", unavailable: true, episodes: [] };
			const which = and(eq(seasons.titleId, title.id), eq(seasons.number, number));
			const [season] = await db.select().from(seasons).where(which);
			if (!season) throw new ApiError("NOT_FOUND", "Not found.");
			const key = `season:${title.id}:${number}`;
			const refresh = () => saveSeason(title.id, externalId, number);
			if (!season.refreshedAt || age(season.refreshedAt) >= clearAfter) {
				await once(key, refresh);
			} else if (age(season.refreshedAt) >= freshFor) {
				later(key, refresh);
			}
			const list = await db
				.select()
				.from(episodes)
				.where(and(eq(episodes.titleId, title.id), eq(episodes.seasonNumber, number)))
				.orderBy(asc(episodes.number));
			return {
				number,
				name: season.name,
				unavailable: false,
				episodes: list.map((episode) => ({
					number: episode.number,
					name: episode.name,
					airDate: episode.airDate,
					runtime: episode.runtimeMin,
					aired: episode.airDate !== null && episode.airDate <= today(),
				})),
			};
		},

		async providers(
			mediaType: MediaType,
			externalId: number,
			region: string,
		): Promise<ProvidersView> {
			const title = await load(mediaType, externalId);
			if (title.purgedAt) return { region, link: null, providers: [] };
			const where = and(eq(providerFetches.titleId, title.id), eq(providerFetches.region, region));
			const [fetched] = await db.select().from(providerFetches).where(where);
			const key = `providers:${title.id}:${region}`;
			const refresh = () => saveProviders(title, region);
			if (!fetched || age(fetched.fetchedAt) >= clearAfter) {
				await once(key, refresh);
			} else if (age(fetched.fetchedAt) >= freshFor) {
				later(key, refresh);
			}
			const list = await db
				.select()
				.from(titleProviders)
				.where(and(eq(titleProviders.titleId, title.id), eq(titleProviders.region, region)))
				.orderBy(
					sql`array_position(array['stream', 'rent', 'buy'], ${titleProviders.offer})`,
					asc(titleProviders.name),
				);
			return {
				region,
				link: list[0]?.tmdbLink ?? null,
				providers: list.map((p) => ({
					offer: p.offer,
					id: p.providerId,
					name: p.name,
				})),
			};
		},

		/** The daily job. Sample rows are ours and never expire. */
		async retain() {
			const due = new Date(now() - refreshAfter);
			const old = and(fromTmdb, lte(titles.refreshedAt, due));
			await db
				.delete(titles)
				.where(and(fromTmdb, or(old, isNotNull(titles.purgedAt)), sql`not ${referenced}`));
			const stale = await db.select().from(titles).where(and(old, referenced));
			for (const row of stale) {
				if (row.purgedAt) continue;
				try {
					await fetchTitle(row.mediaType, row.externalId);
				} catch (error) {
					log({
						level: "warn",
						job: "retention",
						error: describeForLog(error),
					});
					if (age(row.refreshedAt) >= clearAfter) await clear(row.id);
				}
			}
			// Seasons and providers have their own age; both are fetched again on view.
			await db.delete(titleProviders).where(lte(titleProviders.fetchedAt, due));
			await db.delete(providerFetches).where(lte(providerFetches.fetchedAt, due));
			await db.transaction(async (tx) => {
				await tx.execute(sql`delete from ${episodes} using ${seasons}
					where ${episodes.titleId} = ${seasons.titleId}
					and ${episodes.seasonNumber} = ${seasons.number}
					and ${seasons.refreshedAt} <= ${due.toISOString()}`);
				await tx.update(seasons).set({ refreshedAt: null }).where(lte(seasons.refreshedAt, due));
			});
		},

		/** For the end of the TMDB licence: nothing of theirs stays. */
		async purgeAll() {
			const deleted = await db
				.delete(titles)
				.where(and(fromTmdb, sql`not ${referenced}`))
				.returning({ id: titles.id });
			const left = await db.select({ id: titles.id }).from(titles).where(fromTmdb);
			for (const row of left) await clear(row.id);
			return { cleared: left.length, deleted: deleted.length };
		},
	};
}

export type Titles = ReturnType<typeof createTitles>;
