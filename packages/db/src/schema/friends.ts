import { sql } from "drizzle-orm";
import { check, index, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

import { user } from "./auth";

const at = (name: string) => timestamp(name, { withTimezone: true });
const person = (name: string) =>
	text(name)
		.notNull()
		.references(() => user.id, { onDelete: "cascade" });

/** One row per pair, lower id first. A declined row is kept: it times the 30-day wait. */
export const friendships = pgTable(
	"friendships",
	{
		userA: person("user_a"),
		userB: person("user_b"),
		requestedBy: text("requested_by").notNull(),
		status: text("status", { enum: ["pending", "accepted", "declined"] }).notNull(),
		createdAt: at("created_at").notNull().defaultNow(),
		acceptedAt: at("accepted_at"),
		declinedAt: at("declined_at"),
	},
	(table) => [
		primaryKey({ columns: [table.userA, table.userB] }),
		// "C" compares bytes, as the application does; a locale collation orders mixed case differently.
		check("friendships_order", sql`${table.userA} collate "C" < ${table.userB} collate "C"`),
		check("friendships_requester", sql`${table.requestedBy} in (${table.userA}, ${table.userB})`),
		check("friendships_status", sql`${table.status} in ('pending', 'accepted', 'declined')`),
		index("friendships_by_b").on(table.userB),
	],
);

export const blocks = pgTable(
	"blocks",
	{ blockerId: person("blocker_id"), blockedId: person("blocked_id") },
	(table) => [
		primaryKey({ columns: [table.blockerId, table.blockedId] }),
		index("blocks_by_blocked").on(table.blockedId),
	],
);
