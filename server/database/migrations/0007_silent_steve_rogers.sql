-- Old slot data is test data: sign-ups, their log and the slots go; floater stations become ordinary stations.
DELETE FROM "assignment";--> statement-breakpoint
DELETE FROM "assignment_log";--> statement-breakpoint
DELETE FROM "station_slot";--> statement-breakpoint
DELETE FROM "slot";--> statement-breakpoint
UPDATE "station" SET "name" = 'Floater' WHERE "kind" = 'floater' AND "name" = '';--> statement-breakpoint
CREATE TABLE "shift" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"capacity" integer NOT NULL,
	CONSTRAINT "shift_event_id_id_unique" UNIQUE("event_id","id"),
	CONSTRAINT "shift_ends_after_starts" CHECK ("shift"."ends_at" > "shift"."starts_at"),
	CONSTRAINT "shift_capacity_positive" CHECK ("shift"."capacity" >= 1)
);
--> statement-breakpoint
ALTER TABLE "slot" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "station_slot" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "slot" CASCADE;--> statement-breakpoint
DROP TABLE "station_slot" CASCADE;--> statement-breakpoint
ALTER TABLE "assignment" DROP CONSTRAINT "assignment_person_id_slot_id_unique";--> statement-breakpoint
ALTER TABLE "assignment" DROP CONSTRAINT IF EXISTS "assignment_event_id_slot_id_fk";
--> statement-breakpoint
ALTER TABLE "assignment" DROP CONSTRAINT "assignment_event_id_station_id_fk";
--> statement-breakpoint
DROP INDEX "station_one_floater_per_event";--> statement-breakpoint
DROP INDEX "assignment_event_id_slot_id_station_id_idx";--> statement-breakpoint
DROP INDEX "assignment_log_event_id_slot_id_idx";--> statement-breakpoint
ALTER TABLE "assignment" ADD COLUMN "shift_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "assignment_log" ADD COLUMN "shift_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "assignment_log" ADD COLUMN "previous_shift_id" uuid;--> statement-breakpoint
ALTER TABLE "shift" ADD CONSTRAINT "shift_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift" ADD CONSTRAINT "shift_event_id_station_id_fk" FOREIGN KEY ("event_id","station_id") REFERENCES "station"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shift_event_id_station_id_idx" ON "shift" USING btree ("event_id","station_id");--> statement-breakpoint
CREATE INDEX "shift_event_id_starts_at_idx" ON "shift" USING btree ("event_id","starts_at");--> statement-breakpoint
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_event_id_shift_id_fk" FOREIGN KEY ("event_id","shift_id") REFERENCES "shift"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignment_event_id_shift_id_idx" ON "assignment" USING btree ("event_id","shift_id");--> statement-breakpoint
CREATE INDEX "assignment_log_event_id_shift_id_idx" ON "assignment_log" USING btree ("event_id","shift_id");--> statement-breakpoint
ALTER TABLE "station" DROP COLUMN "kind";--> statement-breakpoint
ALTER TABLE "assignment" DROP COLUMN "slot_id";--> statement-breakpoint
ALTER TABLE "assignment" DROP COLUMN "station_id";--> statement-breakpoint
ALTER TABLE "assignment_log" DROP COLUMN "slot_id";--> statement-breakpoint
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_person_id_shift_id_unique" UNIQUE("person_id","shift_id");--> statement-breakpoint
DROP TYPE "station_kind";