/**
 * Stored catalogue rows (ARCHITECTURE.md sections 4 and 6.3). Everything here but
 * `user_titles` is a cache of the upstream and may be refreshed or removed.
 */
import { sql } from "drizzle-orm";
import {
	boolean,
	check,
	date,
	foreignKey,
	index,
	integer,
	pgTable,
	primaryKey,
	smallint,
	text,
	timestamp,
	unique,
} from "drizzle-orm/pg-core";

import { user } from "./auth";

const at = (name: string) => timestamp(name, { withTimezone: true });

export const titles = pgTable(
	"titles",
	{
		id: text("id").primaryKey(),
		source: text("source", { enum: ["tmdb", "fixture"] }).notNull(),
		mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
		externalId: integer("external_id").notNull(),
		isAnime: boolean("is_anime").notNull().default(false),
		name: text("name").notNull(),
		originalName: text("original_name").notNull(),
		overview: text("overview").notNull().default(""),
		posterPath: text("poster_path"),
		backdropPath: text("backdrop_path"),
		stillPath: text("still_path"),
		/** 0: cached before artwork was chosen as textless (DESIGN.md "Artwork rules"). */
		artVersion: smallint("art_version").notNull().default(0),
		releaseDate: date("release_date"),
		runtimeMin: integer("runtime_min"),
		genres: integer("genres").array().notNull().default(sql`'{}'::integer[]`),
		seasonCount: integer("season_count"),
		episodeCount: integer("episode_count"),
		upstreamStatus: text("upstream_status"),
		refreshedAt: at("refreshed_at").notNull(),
		purgedAt: at("purged_at"),
	},
	(table) => [
		unique("titles_identity").on(table.source, table.mediaType, table.externalId),
		check("titles_source", sql`${table.source} in ('tmdb', 'fixture')`),
		check("titles_media_type", sql`${table.mediaType} in ('movie', 'tv')`),
		index("titles_refreshed").on(table.refreshedAt),
	],
);

const titleId = () =>
	text("title_id")
		.notNull()
		.references(() => titles.id, { onDelete: "cascade" });

export const seasons = pgTable(
	"seasons",
	{
		titleId: titleId(),
		number: integer("number").notNull(),
		name: text("name").notNull(),
		episodeCount: integer("episode_count").notNull().default(0),
		airDate: date("air_date"),
		/** When the episodes were fetched; null until they are. */
		refreshedAt: at("refreshed_at"),
	},
	(table) => [primaryKey({ columns: [table.titleId, table.number] })],
);

export const episodes = pgTable(
	"episodes",
	{
		titleId: text("title_id").notNull(),
		seasonNumber: integer("season_number").notNull(),
		number: integer("number").notNull(),
		name: text("name").notNull(),
		airDate: date("air_date"),
		runtimeMin: integer("runtime_min"),
	},
	(table) => [
		primaryKey({ columns: [table.titleId, table.seasonNumber, table.number] }),
		foreignKey({
			columns: [table.titleId, table.seasonNumber],
			foreignColumns: [seasons.titleId, seasons.number],
		}).onDelete("cascade"),
	],
);

export const titleProviders = pgTable(
	"title_providers",
	{
		titleId: titleId(),
		region: text("region").notNull(),
		offer: text("offer", { enum: ["stream", "rent", "buy"] }).notNull(),
		providerId: integer("provider_id").notNull(),
		name: text("name").notNull(),
		logoPath: text("logo_path"),
		tmdbLink: text("tmdb_link"),
		fetchedAt: at("fetched_at").notNull(),
	},
	(table) => [
		primaryKey({
			columns: [table.titleId, table.region, table.offer, table.providerId],
		}),
	],
);

/** Records that a region was asked, so "none available" is a stored answer. */
export const providerFetches = pgTable(
	"provider_fetches",
	{
		titleId: titleId(),
		region: text("region").notNull(),
		fetchedAt: at("fetched_at").notNull(),
	},
	(table) => [primaryKey({ columns: [table.titleId, table.region] })],
);

/** A user's tracking. No cascade from `titles`: a refresh or purge can never erase it. */
export const userTitles = pgTable(
	"user_titles",
	{
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		titleId: text("title_id")
			.notNull()
			.references(() => titles.id),
		status: text("status", {
			enum: ["want", "watching", "completed", "on_hold", "dropped"],
		}).notNull(),
		rating: smallint("rating"),
		notes: text("notes"),
		startedOn: date("started_on"),
		completedOn: date("completed_on"),
		createdAt: at("created_at").notNull().defaultNow(),
		updatedAt: at("updated_at").notNull().defaultNow(),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.titleId] }),
		check(
			"user_titles_status",
			sql`${table.status} in ('want', 'watching', 'completed', 'on_hold', 'dropped')`,
		),
		check("user_titles_rating", sql`${table.rating} between 1 and 10`),
		index("user_titles_by_status").on(table.userId, table.status, table.updatedAt.desc()),
	],
);

/** One per person per title. The rating is not here: it lives in `user_titles`. */
export const reviews = pgTable(
	"reviews",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		titleId: text("title_id")
			.notNull()
			.references(() => titles.id),
		body: text("body").notNull(),
		containsSpoilers: boolean("contains_spoilers").notNull().default(false),
		createdAt: at("created_at").notNull().defaultNow(),
		updatedAt: at("updated_at").notNull().defaultNow(),
	},
	(table) => [
		unique("reviews_one_per_title").on(table.userId, table.titleId),
		check("reviews_body_length", sql`char_length(${table.body}) between 1 and 5000`),
		index("reviews_by_title").on(table.titleId, table.createdAt.desc()),
	],
);

/**
 * Watched episodes. No key to `episodes`, so a catalogue refresh can never erase
 * progress. They belong to the tracking row and go when it is removed.
 */
export const episodeWatches = pgTable(
	"episode_watches",
	{
		userId: text("user_id").notNull(),
		titleId: text("title_id").notNull(),
		seasonNumber: integer("season_number").notNull(),
		episodeNumber: integer("episode_number").notNull(),
		watchedAt: at("watched_at").notNull().defaultNow(),
	},
	(table) => [
		primaryKey({
			columns: [table.userId, table.titleId, table.seasonNumber, table.episodeNumber],
		}),
		foreignKey({
			name: "episode_watches_tracking",
			columns: [table.userId, table.titleId],
			foreignColumns: [userTitles.userId, userTitles.titleId],
		}).onDelete("cascade"),
	],
);

/** A person's own lists. `share_token` is null while the list is not shared. */
export const lists = pgTable(
	"lists",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		description: text("description").notNull().default(""),
		shareToken: text("share_token"),
		createdAt: at("created_at").notNull().defaultNow(),
		updatedAt: at("updated_at").notNull().defaultNow(),
	},
	(table) => [
		unique("lists_share_token").on(table.shareToken),
		check("lists_name_length", sql`char_length(${table.name}) between 1 and 80`),
		check("lists_description_length", sql`char_length(${table.description}) <= 500`),
		index("lists_by_user").on(table.userId, table.createdAt),
	],
);

export const listItems = pgTable(
	"list_items",
	{
		listId: text("list_id")
			.notNull()
			.references(() => lists.id, { onDelete: "cascade" }),
		// No cascade from `titles`: a purge must never empty someone's list.
		titleId: text("title_id")
			.notNull()
			.references(() => titles.id),
		position: integer("position").notNull(),
		note: text("note"),
		addedAt: at("added_at").notNull().defaultNow(),
	},
	(table) => [
		primaryKey({ columns: [table.listId, table.titleId] }),
		index("list_items_by_position").on(table.listId, table.position),
	],
);
