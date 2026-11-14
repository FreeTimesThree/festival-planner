CREATE TABLE "login_release" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"actor_id" uuid NOT NULL,
	"person_id" uuid,
	"released_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "login_release" ADD CONSTRAINT "login_release_actor_id_person_id_fk" FOREIGN KEY ("actor_id") REFERENCES "person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "login_release" ADD CONSTRAINT "login_release_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "login_release_person_id_released_at_idx" ON "login_release" USING btree ("person_id","released_at");