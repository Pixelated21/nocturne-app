CREATE TABLE "import_items" (
	"job_id" text NOT NULL,
	"row_no" integer NOT NULL,
	"raw" jsonb NOT NULL,
	"match_state" text DEFAULT 'pending' NOT NULL,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"title_id" text,
	"applied_at" timestamp with time zone,
	CONSTRAINT "import_items_job_id_row_no_pk" PRIMARY KEY("job_id","row_no"),
	CONSTRAINT "import_items_match_state" CHECK ("import_items"."match_state" in ('pending', 'matched', 'ambiguous', 'unmatched', 'skipped'))
);
--> statement-breakpoint
CREATE TABLE "import_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"counts" jsonb NOT NULL,
	"error_code" text,
	"locked_until" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "import_jobs_source" CHECK ("import_jobs"."source" in ('letterboxd', 'anilist')),
	CONSTRAINT "import_jobs_status" CHECK ("import_jobs"."status" in ('uploaded', 'matching', 'review', 'applying', 'done', 'failed', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "import_items" ADD CONSTRAINT "import_items_job_id_import_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."import_jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_items" ADD CONSTRAINT "import_items_title_id_titles_id_fk" FOREIGN KEY ("title_id") REFERENCES "public"."titles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "import_items_by_state" ON "import_items" USING btree ("job_id","match_state","row_no");--> statement-breakpoint
CREATE INDEX "import_items_by_title" ON "import_items" USING btree ("title_id");--> statement-breakpoint
CREATE UNIQUE INDEX "import_jobs_one_active" ON "import_jobs" USING btree ("user_id") WHERE "import_jobs"."status" in ('uploaded', 'matching', 'review', 'applying');--> statement-breakpoint
CREATE INDEX "import_jobs_queue" ON "import_jobs" USING btree ("created_at") WHERE "import_jobs"."status" in ('uploaded', 'matching');