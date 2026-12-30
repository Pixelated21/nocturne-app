CREATE TABLE "parties" (
	"id" text PRIMARY KEY NOT NULL,
	"host_id" text NOT NULL,
	"title_id" text,
	"name" text NOT NULL,
	"visibility" text NOT NULL,
	"join_code" text NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"max_size" integer NOT NULL,
	"state" text DEFAULT 'lobby' NOT NULL,
	"realm" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	CONSTRAINT "parties_size" CHECK ("parties"."max_size" between 2 and 6),
	CONSTRAINT "parties_visibility" CHECK ("parties"."visibility" in ('public', 'private')),
	CONSTRAINT "parties_state" CHECK ("parties"."state" in ('lobby', 'live', 'ended')),
	CONSTRAINT "parties_realm" CHECK ("parties"."realm" in ('real', 'demo'))
);
--> statement-breakpoint
CREATE TABLE "party_bans" (
	"party_id" text NOT NULL,
	"user_id" text NOT NULL,
	CONSTRAINT "party_bans_party_id_user_id_pk" PRIMARY KEY("party_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "party_members" (
	"party_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "party_members_party_id_user_id_pk" PRIMARY KEY("party_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "party_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"party_id" text NOT NULL,
	"user_id" text,
	"kind" text NOT NULL,
	"body" text NOT NULL,
	"client_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "party_messages_once" UNIQUE("party_id","user_id","client_id"),
	CONSTRAINT "party_messages_length" CHECK (char_length("party_messages"."body") between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "parties" ADD CONSTRAINT "parties_host_id_user_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parties" ADD CONSTRAINT "parties_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_bans" ADD CONSTRAINT "party_bans_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_bans" ADD CONSTRAINT "party_bans_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_members" ADD CONSTRAINT "party_members_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_members" ADD CONSTRAINT "party_members_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_messages" ADD CONSTRAINT "party_messages_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "party_messages" ADD CONSTRAINT "party_messages_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "parties_open_code" ON "parties" USING btree ("join_code") WHERE "parties"."state" <> 'ended';--> statement-breakpoint
CREATE UNIQUE INDEX "parties_one_open_per_host" ON "parties" USING btree ("host_id") WHERE "parties"."state" <> 'ended';--> statement-breakpoint
CREATE INDEX "parties_listing" ON "parties" USING btree ("realm","visibility","state");--> statement-breakpoint
CREATE UNIQUE INDEX "party_members_one_host" ON "party_members" USING btree ("party_id") WHERE "party_members"."role" = 'host';--> statement-breakpoint
CREATE INDEX "party_members_by_user" ON "party_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "party_messages_by_party" ON "party_messages" USING btree ("party_id","created_at");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_party_id_parties_id_fk" FOREIGN KEY ("party_id") REFERENCES "public"."parties"("id") ON DELETE cascade ON UPDATE no action;