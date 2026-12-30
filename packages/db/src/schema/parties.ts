import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, primaryKey, text, timestamp, unique, uniqueIndex } from "drizzle-orm/pg-core";

import { user } from "./auth";
import { titles } from "./catalog";

const at = (name: string) => timestamp(name, { withTimezone: true });
const person = (name: string) =>
	text(name)
		.notNull()
		.references(() => user.id, { onDelete: "cascade" });
const party = () =>
	text("party_id")
		.notNull()
		.references(() => parties.id, { onDelete: "cascade" });

export const parties = pgTable(
	"parties",
	{
		id: text("id").primaryKey(),
		hostId: person("host_id"),
		titleId: text("title_id").references(() => titles.id, { onDelete: "set null" }),
		name: text("name").notNull(),
		visibility: text("visibility", { enum: ["public", "private"] }).notNull(),
		joinCode: text("join_code").notNull(),
		locked: boolean("locked").notNull().default(false),
		maxSize: integer("max_size").notNull(),
		state: text("state", { enum: ["lobby", "live", "ended"] }).notNull().default("lobby"),
		realm: text("realm", { enum: ["real", "demo"] }).notNull(),
		createdAt: at("created_at").notNull().defaultNow(),
		endedAt: at("ended_at"),
		endReason: text("end_reason"),
	},
	(table) => [
		check("parties_size", sql`${table.maxSize} between 2 and 6`),
		check("parties_visibility", sql`${table.visibility} in ('public', 'private')`),
		check("parties_state", sql`${table.state} in ('lobby', 'live', 'ended')`),
		check("parties_realm", sql`${table.realm} in ('real', 'demo')`),
		uniqueIndex("parties_open_code").on(table.joinCode).where(sql`${table.state} <> 'ended'`),
		uniqueIndex("parties_one_open_per_host").on(table.hostId).where(sql`${table.state} <> 'ended'`),
		index("parties_listing").on(table.realm, table.visibility, table.state),
	],
);

export const partyMembers = pgTable(
	"party_members",
	{
		partyId: party(),
		userId: person("user_id"),
		role: text("role", { enum: ["host", "guest"] }).notNull(),
		joinedAt: at("joined_at").notNull().defaultNow(),
		leftAt: at("left_at"),
		muted: boolean("muted").notNull().default(false),
	},
	(table) => [
		primaryKey({ columns: [table.partyId, table.userId] }),
		uniqueIndex("party_members_one_host").on(table.partyId).where(sql`${table.role} = 'host'`),
		index("party_members_by_user").on(table.userId),
	],
);

export const partyBans = pgTable(
	"party_bans",
	{ partyId: party(), userId: person("user_id") },
	(table) => [primaryKey({ columns: [table.partyId, table.userId] })],
);

export const partyMessages = pgTable(
	"party_messages",
	{
		id: text("id").primaryKey(),
		partyId: party(),
		userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
		kind: text("kind", { enum: ["user", "system"] }).notNull(),
		body: text("body").notNull(),
		clientId: text("client_id").notNull(),
		createdAt: at("created_at").notNull().defaultNow(),
	},
	(table) => [
		unique("party_messages_once").on(table.partyId, table.userId, table.clientId),
		check("party_messages_length", sql`char_length(${table.body}) between 1 and 500`),
		index("party_messages_by_party").on(table.partyId, table.createdAt),
	],
);
