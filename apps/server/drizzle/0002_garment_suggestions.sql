CREATE TABLE "garment_suggestion_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_id" uuid NOT NULL,
	"image_id" uuid NOT NULL,
	"status" text NOT NULL,
	"result" jsonb,
	"failure_category" text,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"latency_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "garment_suggestion_requests" ADD CONSTRAINT "garment_suggestion_requests_image_id_garment_images_id_fk" FOREIGN KEY ("image_id") REFERENCES "public"."garment_images"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "garment_suggestion_requests_owner_created_idx" ON "garment_suggestion_requests" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "garment_suggestion_requests_active_image_idx" ON "garment_suggestion_requests" USING btree ("image_id") WHERE status in ('pending', 'succeeded');