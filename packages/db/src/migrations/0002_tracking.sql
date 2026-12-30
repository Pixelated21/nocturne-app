CREATE TABLE "episode_watches" (
	"user_id" text NOT NULL,
	"title_id" text NOT NULL,
	"season_number" integer NOT NULL,
	"episode_number" integer NOT NULL,
	"watched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "episode_watches_user_id_title_id_season_number_episode_number_pk" PRIMARY KEY("user_id","title_id","season_number","episode_number")
);
--> statement-breakpoint
ALTER TABLE "episode_watches" ADD CONSTRAINT "episode_watches_tracking" FOREIGN KEY ("user_id","title_id") REFERENCES "public"."user_titles"("user_id","title_id") ON DELETE cascade ON UPDATE no action;