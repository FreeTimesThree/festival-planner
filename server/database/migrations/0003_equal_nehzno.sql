CREATE TABLE "login_code" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"address" text NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"consumed_at" timestamp with time zone,
	"invalidated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "login_code_address_code_hash_unique" UNIQUE("address","code_hash"),
	CONSTRAINT "login_code_address_lowercase" CHECK ("login_code"."address" = lower("login_code"."address")),
	CONSTRAINT "login_code_attempts_nonnegative" CHECK ("login_code"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"person_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_active_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "platform_admin" (
	"email" text PRIMARY KEY NOT NULL,
	CONSTRAINT "platform_admin_email_lowercase" CHECK ("platform_admin"."email" = lower("platform_admin"."email"))
);
--> statement-breakpoint
ALTER TABLE "person" ADD COLUMN "locale" text;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_person_id_person_id_fk" FOREIGN KEY ("person_id") REFERENCES "person"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "login_code_address_created_at_idx" ON "login_code" USING btree ("address","created_at");--> statement-breakpoint
CREATE INDEX "session_person_id_idx" ON "session" USING btree ("person_id");