import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

import { user } from "./auth";

export const userProfile = pgTable(
	"user_profile",
	{
		userId: text("user_id")
			.primaryKey()
			.references(() => user.id, { onDelete: "cascade" }),
		kind: text("kind", { enum: ["user", "demo", "cast"] })
			.notNull()
			.default("user"),
		handle: text("handle").notNull(),
		onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
		preferredTypes: text("preferred_types").array().notNull().default(sql`'{}'::text[]`),
		preferredGenres: integer("preferred_genres").array().notNull().default(sql`'{}'::integer[]`),
		region: text("region").notNull().default("US"),
		activityVisibility: text("activity_visibility", { enum: ["friends", "private"] })
			.notNull()
			.default("friends"),
		demoExpiresAt: timestamp("demo_expires_at", { withTimezone: true }),
	},
	(table) => [
		uniqueIndex("user_profile_handle_unique").on(sql`lower(${table.handle})`),
		check("user_profile_handle_format", sql`${table.handle} ~ '^[a-z0-9_]{3,20}$'`),
		check("user_profile_kind", sql`${table.kind} in ('user', 'demo', 'cast')`),
		check("user_profile_visibility", sql`${table.activityVisibility} in ('friends', 'private')`),
		index("user_profile_demo_expiry").on(table.demoExpiresAt).where(sql`${table.kind} = 'demo'`),
	],
);

/** One fixed window per key, shared by the API limiter and Better Auth. */
export const rateLimits = pgTable("rate_limits", {
	key: text("key").primaryKey(),
	windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
	count: integer("count").notNull(),
});
