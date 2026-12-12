UPDATE "chore" SET "deleted" = false WHERE "deleted" IS NULL;--> statement-breakpoint
ALTER TABLE "chore" ALTER COLUMN "deleted" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "chore" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "organise_item" ADD COLUMN "deleted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "organise_item" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "person" ADD COLUMN "deleted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "person" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "deleted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "reward" ADD COLUMN "deleted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "reward" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "shopping_catalog" ADD COLUMN "deleted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "shopping_catalog" ADD COLUMN "deleted_at" timestamp;--> statement-breakpoint
ALTER TABLE "vehicle_service" ADD COLUMN "deleted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicle_service" ADD COLUMN "deleted_at" timestamp;