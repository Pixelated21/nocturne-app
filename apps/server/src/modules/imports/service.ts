/**
 * Import jobs and the in-process worker, ARCHITECTURE.md §5.4. A job belongs to
 * whoever holds its lease; a lease that runs out is free to take, so a restart
 * carries on at the first pending row.
 */
import type { Db } from "@nocturne/db";
import { userProfile } from "@nocturne/db/schema/app";
import { episodeWatches, userTitles } from "@nocturne/db/schema/catalog";
import { importItems, importJobs } from "@nocturne/db/schema/imports";
import bundled from "@nocturne/db/seed/anime-map.json";
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";

import { ApiError, describeForLog } from "../../http/errors";
import type { Titles } from "../titles/service";
import { type AnimeMap, readAniList } from "./anilist";
import { mergeRows, placeProgress } from "./anime";
import { readLetterboxd } from "./letterboxd";
import { titleCandidate } from "./matcher";
import type {
	Choice,
	ImportItem,
	ImportJob,
	ImportRow,
	Matcher,
	MatchState,
	OnConflict,
	Placement,
} from "./types";

const leaseMs = 30_000;
/** Failures in a row before the job gives up. */
const maxAttempts = 5;
const batch = 100;
const rawRowsKeptMs = 7 * 86_400_000;
/** A review nobody comes back to is given up, so its catalogue data goes too. */
const reviewKeptMs = 30 * 86_400_000;
/** The tracking API's limit on a note. */
const maxNotes = 2000;

type Dependencies = {
	db: Db;
	match: Matcher;
	titles: Titles;
	log: (entry: Record<string, unknown>) => void;
	now?: () => number;
	animeMap?: AnimeMap;
};

const notFound = () => new ApiError("NOT_FOUND", "Import not found.");
const busy = () =>
	new ApiError("CONFLICT", "You already have an import in progress. Finish or cancel it first.");

export function createImports({
	db,
	match,
	titles,
	log,
	now = Date.now,
	animeMap = bundled.entries as unknown as AnimeMap,
}: Dependencies) {
	let running: Promise<void> | null = null;
	let stopping = false;

	async function owned(userId: string, id: string) {
		const [job] = await db
			.select()
			.from(importJobs)
			.where(and(eq(importJobs.id, id), eq(importJobs.userId, userId)));
		if (!job) throw notFound();
		return job;
	}

	const tally = async (jobId: string, tx: Pick<Db, "select"> = db) => {
		const found = await tx
			.select({ state: importItems.matchState, n: count() })
			.from(importItems)
			.where(eq(importItems.jobId, jobId))
			.groupBy(importItems.matchState);
		return Object.fromEntries(found.map((row) => [row.state, row.n])) as Partial<
			Record<MatchState, number>
		>;
	};

	async function view(job: typeof importJobs.$inferSelect): Promise<ImportJob> {
		return {
			id: job.id,
			source: job.source,
			status: job.status,
			// Live while the rows exist; afterwards what was stored when they went.
			counts: {
				pending: 0,
				matched: 0,
				ambiguous: 0,
				unmatched: 0,
				skipped: 0,
				added: 0,
				updated: 0,
				unchanged: 0,
				...job.counts,
				...(await tally(job.id)),
			},
			errorCode: job.errorCode,
			createdAt: job.createdAt.toISOString(),
			finishedAt: job.finishedAt?.toISOString() ?? null,
		};
	}

	const claim = () =>
		db.transaction(async (tx) => {
			const [next] = await tx
				.select({ id: importJobs.id, failures: importJobs.attempts })
				.from(importJobs)
				.where(
					and(
						inArray(importJobs.status, ["uploaded", "matching"]),
						or(isNull(importJobs.lockedUntil), lte(importJobs.lockedUntil, new Date(now()))),
					),
				)
				.orderBy(asc(importJobs.createdAt))
				.limit(1)
				.for("update", { skipLocked: true });
			if (!next) return null;
			const lease = new Date(now() + leaseMs);
			await tx
				.update(importJobs)
				.set({ status: "matching", lockedUntil: lease })
				.where(eq(importJobs.id, next.id));
			return { ...next, lease };
		});

	async function run(job: { id: string; lease: Date; failures: number }) {
		let { lease, failures } = job;
		/** Changes the job only while it is still ours: not cancelled, not taken over. */
		const keep = async (set: Partial<typeof importJobs.$inferInsert>) => {
			const kept = await db
				.update(importJobs)
				.set(set)
				.where(
					and(
						eq(importJobs.id, job.id),
						eq(importJobs.status, "matching"),
						eq(importJobs.lockedUntil, lease),
					),
				)
				.returning({ id: importJobs.id });
			if (set.lockedUntil) lease = set.lockedUntil;
			return kept.length > 0;
		};

		for (;;) {
			const rows = await db
				.select({ rowNo: importItems.rowNo, raw: importItems.raw })
				.from(importItems)
				.where(and(eq(importItems.jobId, job.id), eq(importItems.matchState, "pending")))
				.orderBy(asc(importItems.rowNo))
				.limit(batch);
			if (rows.length === 0) {
				await keep({ status: "review", lockedUntil: null });
				return;
			}
			for (const { rowNo, raw } of rows) {
				if (stopping) {
					await keep({ lockedUntil: null });
					return;
				}
				try {
					const found = await match(raw);
					if (!(await keep({ lockedUntil: new Date(now() + leaseMs) }))) return;
					await db
						.update(importItems)
						.set({
							matchState: found.state,
							titleId: found.titleId,
							candidates: found.candidates,
							...(raw.anime && { raw: { ...raw, anime: { ...raw.anime, place: found.place } } }),
						})
						.where(
							and(
								eq(importItems.jobId, job.id),
								eq(importItems.rowNo, rowNo),
								eq(importItems.matchState, "pending"),
							),
						);
				} catch (error) {
					await failed(job.id, error, keep);
					return;
				}
				if (failures > 0) {
					failures = 0;
					await keep({ attempts: 0 });
				}
			}
		}
	}

	async function failed(
		id: string,
		error: unknown,
		keep: (set: Partial<typeof importJobs.$inferInsert>) => Promise<boolean>,
	) {
		// The upstream said when to come back: that is waiting, not failing.
		const wait = error instanceof ApiError ? error.details.retryAfter : undefined;
		if (wait !== undefined) {
			await keep({ lockedUntil: new Date(now() + wait * 1000) });
			return;
		}
		log({ level: "error", job: "import", error: describeForLog(error) });
		const [row] = await db
			.select({ attempts: importJobs.attempts })
			.from(importJobs)
			.where(eq(importJobs.id, id));
		const attempts = (row?.attempts ?? 0) + 1;
		if (attempts >= maxAttempts) {
			await keep({
				status: "failed",
				errorCode: "MATCH_FAILED",
				finishedAt: new Date(now()),
				lockedUntil: null,
				attempts,
			});
		} else {
			// The lease doubles as the back-off: nobody retries until it runs out.
			await keep({ attempts, lockedUntil: new Date(now() + Math.min(2 ** attempts, 60) * 1000) });
		}
	}

	const toItem = (item: typeof importItems.$inferSelect): ImportItem => ({
		rowNo: item.rowNo,
		row: item.raw,
		matchState: item.matchState,
		titleId: item.titleId,
		candidates: item.candidates,
	});

	const notInReview = () => new ApiError("CONFLICT", "This import is no longer open for changes.");

	/** The job row, locked until the transaction ends: apply, cancel and choices take turns. */
	const lock = async (tx: Pick<Db, "select">, id: string) => {
		const [job] = await tx.select().from(importJobs).where(eq(importJobs.id, id)).for("update");
		if (!job) throw notFound();
		return job;
	};

	/** One batch in one transaction. False once there is nothing left to do. */
	const applyBatch = (userId: string, id: string, onConflict: OnConflict) =>
		db.transaction(async (tx) => {
			const job = await lock(tx, id);
			if (job.status !== "applying") return false;
			const rows = await tx
				.select({ rowNo: importItems.rowNo, raw: importItems.raw, titleId: importItems.titleId })
				.from(importItems)
				.where(
					and(
						eq(importItems.jobId, id),
						eq(importItems.matchState, "matched"),
						isNull(importItems.appliedAt),
						isNotNull(importItems.titleId),
					),
				)
				.orderBy(asc(importItems.rowNo))
				.limit(batch);
			if (!rows.length) {
				await tx
					.update(importJobs)
					.set({ status: "done", finishedAt: new Date(now()) })
					.where(eq(importJobs.id, id));
				return false;
			}

			// Rows of one title make one entry, so its later rows come along now.
			const siblings = await tx
				.select({ rowNo: importItems.rowNo, raw: importItems.raw, titleId: importItems.titleId })
				.from(importItems)
				.where(
					and(
						eq(importItems.jobId, id),
						eq(importItems.matchState, "matched"),
						isNull(importItems.appliedAt),
						inArray(importItems.titleId, rows.map((row) => row.titleId as string)),
						gt(importItems.rowNo, rows.at(-1)?.rowNo ?? 0),
					),
				)
				.orderBy(asc(importItems.rowNo));
			rows.push(...siblings);
			const wanted = new Map<string, ImportRow[]>();
			for (const { titleId, raw } of rows) {
				if (titleId) wanted.set(titleId, [...(wanted.get(titleId) ?? []), raw]);
			}
			const earlier = await tx
				.select({ titleId: importItems.titleId })
				.from(importItems)
				.where(
					and(
						eq(importItems.jobId, id),
						isNotNull(importItems.appliedAt),
						inArray(importItems.titleId, [...wanted.keys()]),
					),
				);
			for (const { titleId } of earlier) wanted.delete(titleId as string);

			const at = new Date(now());
			const merged = [...wanted].map(([titleId, group]) => ({ titleId, ...mergeRows(group) }));
			const values = merged.map((entry) => ({
				userId,
				titleId: entry.titleId,
				status: entry.status,
				rating: entry.rating,
				notes: entry.review?.slice(0, maxNotes) ?? null,
				startedOn: entry.startedOn,
				completedOn: entry.status === "completed" ? entry.completedOn : null,
				updatedAt: at,
			}));
			// Anime entries joined into another row's title are not "left as they were".
			const joined = job.source === "anilist" ? rows.length - wanted.size : 0;
			const added = values.length
				? await tx.insert(userTitles).values(values).onConflictDoNothing().returning({ id: userTitles.titleId })
				: [];
			const fresh = new Set(added.map((row) => row.id));
			const there = onConflict === "replace" ? values.filter((v) => !fresh.has(v.titleId)) : [];
			if (there.length) {
				// What the file does not say is left as it was.
				await tx
					.insert(userTitles)
					.values(there)
					.onConflictDoUpdate({
						target: [userTitles.userId, userTitles.titleId],
						set: {
							status: sql`excluded.status`,
							rating: sql`coalesce(excluded.rating, ${userTitles.rating})`,
							notes: sql`coalesce(excluded.notes, ${userTitles.notes})`,
							startedOn: sql`coalesce(excluded.started_on, ${userTitles.startedOn})`,
							completedOn: sql`case when excluded.status = 'completed'
								then coalesce(excluded.completed_on, ${userTitles.completedOn}) end`,
							updatedAt: at,
						},
					});
			}

			// Episodes go only to entries this file wrote; nothing seen is ever unmarked.
			const written = new Set([...fresh, ...there.map((value) => value.titleId)]);
			const watches = merged
				.filter((entry) => written.has(entry.titleId))
				.flatMap(({ titleId, marks }) =>
					marks.flatMap(([seasonNumber, from, to]) =>
						Array.from({ length: to - from + 1 }, (_, i) => ({
							userId,
							titleId,
							seasonNumber,
							episodeNumber: from + i,
							watchedAt: at,
						})),
					),
				);
			for (let from = 0; from < watches.length; from += 1000) {
				await tx.insert(episodeWatches).values(watches.slice(from, from + 1000)).onConflictDoNothing();
			}

			await tx
				.update(importItems)
				.set({ appliedAt: at })
				.where(
					and(
						eq(importItems.jobId, id),
						inArray(
							importItems.rowNo,
							rows.map((row) => row.rowNo),
						),
					),
				);
			await tx
				.update(importJobs)
				.set({
					counts: {
						...job.counts,
						added: (job.counts.added ?? 0) + fresh.size,
						updated: (job.counts.updated ?? 0) + there.length,
						unchanged: (job.counts.unchanged ?? 0) + rows.length - joined - fresh.size - there.length,
						...(job.source === "anilist" && { merged: (job.counts.merged ?? 0) + joined }),
					},
				})
				.where(eq(importJobs.id, id));
			return true;
		});

	return {
		/** Which catalogue the sample file has to match. */
		source: titles.source,

		/** Asked before the upload is read, so a refusal costs nothing. */
		async assertMayUpload(userId: string, sample = false) {
			const [profile] = await db
				.select({ kind: userProfile.kind })
				.from(userProfile)
				.where(eq(userProfile.userId, userId));
			// A missing profile is a new real account: demo ones are made with theirs.
			const demo = !!profile && profile.kind !== "user";
			if (demo && !sample) {
				throw new ApiError("DEMO_RESTRICTED", "The demo account cannot upload files.");
			}
			if (!demo && sample) {
				throw new ApiError("VALIDATION", "The sample file is only for the demo.");
			}
			const [active] = await db
				.select({ id: importJobs.id })
				.from(importJobs)
				.where(
					and(
						eq(importJobs.userId, userId),
						inArray(importJobs.status, ["uploaded", "matching", "review", "applying"]),
					),
				);
			if (active) throw busy();
		},

		/** The uploaded file as rows, or a message saying what is wrong with it. */
		read: (source: "letterboxd" | "anilist", bytes: Uint8Array, filename: string) =>
			source === "anilist"
				? Promise.resolve().then(() => readAniList(bytes, animeMap))
				: readLetterboxd(bytes, filename),

		async create(
			userId: string,
			source: "letterboxd" | "anilist",
			{ rows, ignoredRows, manga }: { rows: ImportRow[]; ignoredRows: number; manga?: number },
		) {
			const job = await db.transaction(async (tx) => {
				const [made] = await tx
					.insert(importJobs)
					.values({
						id: Bun.randomUUIDv7(),
						userId,
						source,
						counts: { total: rows.length, ignoredRows, manga },
						createdAt: new Date(now()),
					})
					// The one-active-job index decides between two uploads arriving together.
					.onConflictDoNothing()
					.returning();
				if (!made) throw busy();
				for (let at = 0; at < rows.length; at += 500) {
					await tx.insert(importItems).values(
						rows.slice(at, at + 500).map((raw, i) => ({ jobId: made.id, rowNo: at + i + 1, raw })),
					);
				}
				return made;
			});
			return view(job);
		},

		get: async (userId: string, id: string) => view(await owned(userId, id)),

		/** The newest job, so it can be found again after leaving the page. */
		async latest(userId: string) {
			const [job] = await db
				.select()
				.from(importJobs)
				.where(eq(importJobs.userId, userId))
				.orderBy(desc(importJobs.createdAt), desc(importJobs.id))
				.limit(1);
			return { job: job ? await view(job) : null };
		},

		/** Chooses a film for a row, or leaves it out. Nothing reaches the library here. */
		async choose(userId: string, id: string, rowNo: number, choice: Choice): Promise<ImportItem> {
			const job = await owned(userId, id);
			if (job.status !== "review") throw notInReview();
			// Fetched before the lock: the upstream can be slow.
			let found: ImportItem["candidates"][number] | null = null;
			let place: Placement | null = null;
			if (!("skip" in choice)) {
				const [item] = await db
					.select()
					.from(importItems)
					.where(and(eq(importItems.jobId, id), eq(importItems.rowNo, rowNo)));
				if (!item) throw notFound();
				const { anime } = item.raw;
				if ("tmdbId" in choice) {
					const type = choice.type ?? "movie";
					if (type === "tv" && !anime) throw new ApiError("VALIDATION", "Only films can be picked for this row.");
					const title = await titleCandidate(titles, type, choice.tmdbId);
					if (!title) throw new ApiError("NOT_FOUND", "That title was not found.");
					found = anime ? { ...title, mediaType: type, tmdbId: choice.tmdbId } : title;
				} else {
					found = item.candidates.find((c) => c.titleId === choice.titleId) ?? null;
					if (!found) throw new ApiError("VALIDATION", "That film was not offered for this row.");
				}
				if (anime && found.mediaType === "tv" && found.tmdbId) {
					const { tmdb } = anime;
					// The map's season holds only for the series the map named.
					place = await placeProgress(titles, found.tmdbId, {
						progress: anime.progress,
						status: item.raw.status,
						target: tmdb && "tv" in tmdb && tmdb.tv === found.tmdbId ? tmdb : null,
					});
				}
			}
			return db.transaction(async (tx) => {
				if ((await lock(tx, id)).status !== "review") throw notInReview();
				const row = and(eq(importItems.jobId, id), eq(importItems.rowNo, rowNo));
				const [item] = await tx.select().from(importItems).where(row);
				if (!item) throw notFound();
				let { candidates, raw } = item;
				const titleId = found?.titleId ?? null;
				if (found) {
					if (!candidates.some((c) => c.titleId === titleId)) {
						candidates = [...candidates, found].slice(-6);
					}
					if (raw.anime) raw = { ...raw, anime: { ...raw.anime, place } };
				}
				const matchState = titleId ? "matched" : "skipped";
				await tx.update(importItems).set({ matchState, titleId, candidates, raw }).where(row);
				return toItem({ ...item, matchState, titleId, candidates, raw });
			});
		},

		/** Writes the matched rows to the library. Safe to repeat, and carries on if interrupted. */
		async apply(userId: string, id: string, onConflict: OnConflict) {
			await owned(userId, id);
			await db.transaction(async (tx) => {
				const { status } = await lock(tx, id);
				if (status === "review") {
					await tx.update(importJobs).set({ status: "applying" }).where(eq(importJobs.id, id));
				} else if (status !== "applying" && status !== "done") {
					throw notInReview();
				}
			});
			while (await applyBatch(userId, id, onConflict));
			return view(await owned(userId, id));
		},

		/** Gives the job up. Rows an interrupted apply already wrote stay in the library. */
		async cancel(userId: string, id: string) {
			await owned(userId, id);
			await db.transaction(async (tx) => {
				const { status } = await lock(tx, id);
				if (status === "cancelled") return;
				if (status === "done" || status === "failed") throw notInReview();
				await tx
					.update(importJobs)
					.set({ status: "cancelled", finishedAt: new Date(now()), lockedUntil: null })
					.where(eq(importJobs.id, id));
			});
			return view(await owned(userId, id));
		},

		async items(
			userId: string,
			id: string,
			{ state, cursor = 0, limit = 24 }: { state?: MatchState; cursor?: number; limit?: number },
		) {
			await owned(userId, id);
			const found = await db
				.select()
				.from(importItems)
				.where(
					and(
						eq(importItems.jobId, id),
						gt(importItems.rowNo, cursor),
						state && eq(importItems.matchState, state),
					),
				)
				.orderBy(asc(importItems.rowNo))
				.limit(limit + 1);
			const items = found.slice(0, limit).map(toItem);
			const last = found.length > limit ? items.at(-1) : undefined;
			return { items, nextCursor: last ? String(last.rowNo) : null };
		},

		/** Matches queued jobs until none is free to take. Safe to call at any time. */
		work(): Promise<void> {
			running ??= (async () => {
				while (!stopping) {
					const job = await claim();
					if (!job) return;
					await run(job);
				}
			})().finally(() => {
				running = null;
			});
			return running;
		},

		/** For shutdown: finishes the row in hand and gives the job back. */
		async stop() {
			stopping = true;
			await running;
		},

		/** Uploaded rows are kept 7 days after a job ends; its numbers are kept. */
		async retain() {
			await db
				.update(importJobs)
				.set({ status: "cancelled", finishedAt: new Date(now()) })
				.where(
					and(eq(importJobs.status, "review"), lt(importJobs.createdAt, new Date(now() - reviewKeptMs))),
				);
			const old = await db
				.select({ id: importJobs.id })
				.from(importJobs)
				.where(
					and(
						lt(importJobs.finishedAt, new Date(now() - rawRowsKeptMs)),
						sql`exists (select 1 from ${importItems} where ${importItems.jobId} = ${importJobs.id})`,
					),
				);
			for (const job of old) {
				await db.transaction(async (tx) => {
					// Another run may have been here: take the row, then look again.
					const [held] = await tx
						.select({ counts: importJobs.counts })
						.from(importJobs)
						.where(eq(importJobs.id, job.id))
						.for("update");
					if (!held || !(await tx.$count(importItems, eq(importItems.jobId, job.id)))) return;
					await tx
						.update(importJobs)
						.set({ counts: { ...held.counts, ...(await tally(job.id, tx)) } })
						.where(eq(importJobs.id, job.id));
					await tx.delete(importItems).where(eq(importItems.jobId, job.id));
				});
			}
		},
	};
}

export type ImportsService = ReturnType<typeof createImports>;
