CREATE TYPE "event_status" AS ENUM('concept', 'ongoing', 'archived');--> statement-breakpoint
CREATE TYPE "station_kind" AS ENUM('normal', 'floater');--> statement-breakpoint
CREATE TABLE "person" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"email" text NOT NULL,
	"name" text,
	CONSTRAINT "person_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "owner_allowlist" (
	"email" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"timezone" text DEFAULT 'Europe/Berlin' NOT NULL,
	"status" "event_status" DEFAULT 'concept' NOT NULL,
	CONSTRAINT "event_ends_after_starts" CHECK ("event"."ends_at" > "event"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "membership" (
	"event_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"is_manager" boolean DEFAULT false NOT NULL,
	"is_owner" boolean DEFAULT false NOT NULL,
	CONSTRAINT "membership_event_id_person_id_pk" PRIMARY KEY("event_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "slot" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	CONSTRAINT "slot_event_id_id_unique" UNIQUE("event_id","id"),
	CONSTRAINT "slot_ends_after_starts" CHECK ("slot"."ends_at" > "slot"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "station" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"location" text,
	"kind" "station_kind" DEFAULT 'normal' NOT NULL,
	CONSTRAINT "station_event_id_id_unique" UNIQUE("event_id","id")
);
--> statement-breakpoint
CREATE TABLE "station_slot" (
	"event_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"slot_id" uuid NOT NULL,
	"required" integer NOT NULL,
	CONSTRAINT "station_slot_station_id_slot_id_pk" PRIMARY KEY("station_id","slot_id"),
	CONSTRAINT "station_slot_required_positive" CHECK ("station_slot"."required" >= 1)
);
--> statement-breakpoint
ALTER TABLE "event" ADD CONSTRAINT "event_owner_id_person_id_fk" FOREIGN KEY ("owner_id") REFERENCES "person"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot" ADD CONSTRAINT "slot_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station" ADD CONSTRAINT "station_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_slot" ADD CONSTRAINT "station_slot_event_station_fk" FOREIGN KEY ("event_id","station_id") REFERENCES "station"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "station_slot" ADD CONSTRAINT "station_slot_event_slot_fk" FOREIGN KEY ("event_id","slot_id") REFERENCES "slot"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "station_one_floater_per_event" ON "station" USING btree ("event_id") WHERE "station"."kind" = 'floater';