import { sql } from "drizzle-orm";
import { check, index, jsonb, pgTable, text, timestamp, unique } from "drizzle-orm/pg-core";

import { user } from "./auth";
import { lists, titles } from "./catalog";
import { parties } from "./parties";

const at = (name: string) => timestamp(name, { withTimezone: true });
const person = (name: string) =>
	text(name).references(() => user.id, { onDelete: "cascade" });

/** What somebody did, for their diary and their friends' feed. Written with the change itself. */
export const activityEvents = pgTable(
	"activity_events",
	{
		id: text("id").primaryKey(),
		userId: person("user_id").notNull(),
		type: text("type", { enum: ["tracked", "review", "list"] }).notNull(),
		titleId: text("title_id").references(() => titles.id, { onDelete: "set null" }),
		listId: text("list_id").references(() => lists.id, { onDelete: "cascade" }),
		/** Never anything private: no notes, no review text, no names that can change. */
		data: jsonb("data")
			.$type<{
				action?: "status" | "rating" | "episodes";
				status?: "want" | "watching" | "completed" | "on_hold" | "dropped";
				rating?: number | null;
				season?: number;
				episode?: number;
				count?: number;
			}>()
			.notNull()
			.default(sql`'{}'::jsonb`),
		createdAt: at("created_at").notNull().defaultNow(),
	},
	(table) => [
		check("activity_events_type", sql`${table.type} in ('tracked', 'review', 'list')`),
		index("activity_events_by_user").on(table.userId, table.createdAt.desc(), table.id),
	],
);

export const notifications = pgTable(
	"notifications",
	{
		id: text("id").primaryKey(),
		userId: person("user_id").notNull(),
		type: text("type", { enum: ["friend_request", "friend_accept", "party_invite"] }).notNull(),
		actorId: person("actor_id"),
		partyId: text("party_id").references(() => parties.id, { onDelete: "cascade" }),
		/** One row per thing to say, however often it is said. */
		dedupeKey: text("dedupe_key").notNull(),
		readAt: at("read_at"),
		createdAt: at("created_at").notNull().defaultNow(),
	},
	(table) => [
		unique("notifications_once").on(table.userId, table.dedupeKey),
		index("notifications_by_user").on(table.userId, table.createdAt.desc()),
	],
);
