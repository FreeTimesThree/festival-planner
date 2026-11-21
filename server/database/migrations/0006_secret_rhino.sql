ALTER TABLE "event" ADD COLUMN "locales" text[] DEFAULT '{de,en}' NOT NULL;--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "default_locale" text DEFAULT 'de' NOT NULL;--> statement-breakpoint
ALTER TABLE "station" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_locales_not_empty" CHECK (cardinality("event"."locales") >= 1);--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_locales_supported" CHECK ("event"."locales" <@ ARRAY['de', 'en']::text[]);--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_default_locale_in_locales" CHECK ("event"."default_locale" = ANY("event"."locales"));