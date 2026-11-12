CREATE TYPE "assignment_action" AS ENUM('signed_up', 'station_changed', 'withdrawn', 'assigned_by_manager', 'removed_by_manager', 'moved_by_manager');--> statement-breakpoint
CREATE TABLE "assignment" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"slot_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"station_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignment_person_id_slot_id_unique" UNIQUE("person_id","slot_id")
);
--> statement-breakpoint
CREATE TABLE "assignment_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"event_id" uuid NOT NULL,
	"slot_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"station_id" uuid,
	"previous_station_id" uuid,
	"action" "assignment_action" NOT NULL,
	"author_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_event_id_slot_id_fk" FOREIGN KEY ("event_id","slot_id") REFERENCES "slot"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment" ADD CONSTRAINT "assignment_event_id_station_id_fk" FOREIGN KEY ("event_id","station_id") REFERENCES "station"("event_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_log" ADD CONSTRAINT "assignment_log_event_id_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignment_event_id_slot_id_station_id_idx" ON "assignment" USING btree ("event_id","slot_id","station_id");--> statement-breakpoint
CREATE INDEX "assignment_event_id_person_id_idx" ON "assignment" USING btree ("event_id","person_id");--> statement-breakpoint
CREATE INDEX "assignment_log_event_id_slot_id_idx" ON "assignment_log" USING btree ("event_id","slot_id");--> statement-breakpoint
CREATE INDEX "assignment_log_event_id_person_id_idx" ON "assignment_log" USING btree ("event_id","person_id");