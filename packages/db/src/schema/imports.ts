import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core";

import { user } from "./auth";
import { titles } from "./catalog";

const at = (name: string) => timestamp(name, { withTimezone: true });

export const importJobs = pgTable(
	"import_jobs",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		source: text("source", { enum: ["letterboxd", "anilist"] }).notNull(),
		status: text("status", {
			enum: ["uploaded", "matching", "review", "applying", "done", "failed", "cancelled"],
		})
			.notNull()
			.default("uploaded"),
		/** What the items cannot say: rows the parser left out, and the total once they are gone. */
		counts: jsonb("counts")
			.$type<{ total: number; ignoredRows: number; added?: number; updated?: number; unchanged?: number; manga?: number; merged?: number }>()
			.notNull(),
		errorCode: text("error_code"),
		lockedUntil: at("locked_until"),
		/** Failures in a row; matching a row sets it back to none. */
		attempts: integer("attempts").notNull().default(0),
		createdAt: at("created_at").notNull().defaultNow(),
		finishedAt: at("finished_at"),
	},
	(table) => [
		check("import_jobs_source", sql`${table.source} in ('letterboxd', 'anilist')`),
		check(
			"import_jobs_status",
			sql`${table.status} in ('uploaded', 'matching', 'review', 'applying', 'done', 'failed', 'cancelled')`,
		),
		// One job at a time per person, held by the database.
		uniqueIndex("import_jobs_one_active")
			.on(table.userId)
			.where(sql`${table.status} in ('uploaded', 'matching', 'review', 'applying')`),
		index("import_jobs_queue")
			.on(table.createdAt)
			.where(sql`${table.status} in ('uploaded', 'matching')`),
	],
);

export const importItems = pgTable(
	"import_items",
	{
		jobId: text("job_id")
			.notNull()
			.references(() => importJobs.id, { onDelete: "cascade" }),
		rowNo: integer("row_no").notNull(),
		raw: jsonb("raw")
			.$type<{
				name: string;
				year: number | null;
				uri: string | null;
				status: "want" | "watching" | "completed" | "on_hold" | "dropped";
				rating: number | null;
				completedOn: string | null;
				review: string | null;
				/** AniList rows: see `AnimeRow` in the server's import types. */
				anime?: {
					id: number;
					progress: number;
					startedOn: string | null;
					tmdb?: { tv: number; s?: number; o?: number } | { movie: number[] };
					place?: {
						marks: [number, number, number][];
						showEpisodes: number;
						unknownSeason: boolean;
					} | null;
				};
			}>()
			.notNull(),
		matchState: text("match_state", {
			enum: ["pending", "matched", "ambiguous", "unmatched", "skipped"],
		})
			.notNull()
			.default("pending"),
		candidates: jsonb("candidates")
			.$type<
				{
					titleId: string;
					name: string;
					year: number | null;
					posterUrl: string | null;
					mediaType?: "movie" | "tv";
					tmdbId?: number;
				}[]
			>()
			.notNull()
			.default(sql`'[]'::jsonb`),
		titleId: text("title_id").references(() => titles.id, { onDelete: "set null" }),
		appliedAt: at("applied_at"),
	},
	(table) => [
		primaryKey({ columns: [table.jobId, table.rowNo] }),
		check(
			"import_items_match_state",
			sql`${table.matchState} in ('pending', 'matched', 'ambiguous', 'unmatched', 'skipped')`,
		),
		index("import_items_by_state").on(table.jobId, table.matchState, table.rowNo),
		index("import_items_by_title").on(table.titleId),
	],
);
