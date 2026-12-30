ALTER TABLE "titles" ADD COLUMN "still_path" text;--> statement-breakpoint
ALTER TABLE "titles" ADD COLUMN "art_version" smallint DEFAULT 0 NOT NULL;