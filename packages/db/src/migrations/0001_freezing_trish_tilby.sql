CREATE TABLE "episodes" (
	"title_id" text NOT NULL,
	"season_number" integer NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"air_date" date,
	"runtime_min" integer,
	CONSTRAINT "episodes_title_id_season_number_number_pk" PRIMARY KEY("title_id","season_number","number")
);
--> statement-breakpoint
CREATE TABLE "provider_fetches" (
	"title_id" text NOT NULL,
	"region" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "provider_fetches_title_id_region_pk" PRIMARY KEY("title_id","region")
);
--> statement-breakpoint
CREATE TABLE "seasons" (
	"title_id" text NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"episode_count" integer DEFAULT 0 NOT NULL,
	"air_date" date,
	"refreshed_at" timestamp with time zone,
	CONSTRAINT "seasons_title_id_number_pk" PRIMARY KEY("title_id","number")
);
--> statement-breakpoint
CREATE TABLE "title_providers" (
	"title_id" text NOT NULL,
	"region" text NOT NULL,
	"offer" text NOT NULL,
	"provider_id" integer NOT NULL,
	"name" text NOT NULL,
	"logo_path" text,
	"tmdb_link" text,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "title_providers_title_id_region_offer_provider_id_pk" PRIMARY KEY("title_id","region","offer","provider_id")
);
--> statement-breakpoint
CREATE TABLE "titles" (
	"id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"media_type" text NOT NULL,
	"external_id" integer NOT NULL,
	"is_anime" boolean DEFAULT false NOT NULL,
	"name" text NOT NULL,
	"original_name" text NOT NULL,
	"overview" text DEFAULT '' NOT NULL,
	"poster_path" text,
	"backdrop_path" text,
	"release_date" date,
	"runtime_min" integer,
	"genres" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"season_count" integer,
	"episode_count" integer,
	"upstream_status" text,
	"refreshed_at" timestamp with time zone NOT NULL,
	"purged_at" timestamp with time zone,
	CONSTRAINT "titles_identity" UNIQUE("source","media_type","external_id"),
	CONSTRAINT "titles_source" CHECK ("titles"."source" in ('tmdb', 'fixture')),
	CONSTRAINT "titles_media_type" CHECK ("titles"."media_type" in ('movie', 'tv'))
);
--> statement-breakpoint
CREATE TABLE "user_titles" (
	"user_id" text NOT NULL,
	"title_id" text NOT NULL,
	"status" text NOT NULL,
	"rating" smallint,
	"notes" text,
	"started_on" date,
	"completed_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_titles_user_id_title_id_pk" PRIMARY KEY("user_id","title_id"),
	CONSTRAINT "user_titles_status" CHECK ("user_titles"."status" in ('want', 'watching', 'completed', 'on_hold', 'dropped')),
	CONSTRAINT "user_titles_rating" CHECK ("user_titles"."rating" between 1 and 10)
);
--> statement-breakpoint
ALTER TABLE "episodes" ADD CONSTRAINT "episodes_title_id_season_number_seasons_title_id_number_fk" FOREIGN KEY ("title_id","season_number") REFERENCES "public"."seasons"("title_id","number") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_fetches" ADD CONSTRAINT "provider_fetches_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "title_providers" ADD CONSTRAINT "title_providers_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_titles" ADD CONSTRAINT "user_titles_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_titles" ADD CONSTRAINT "user_titles_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "titles_refreshed" ON "titles" USING btree ("refreshed_at");--> statement-breakpoint
CREATE INDEX "user_titles_by_status" ON "user_titles" USING btree ("user_id","status","updated_at" DESC NULLS LAST);