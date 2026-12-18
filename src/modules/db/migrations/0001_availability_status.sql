CREATE TYPE "public"."availability_status" AS ENUM('disponible', 'no_disponible', 'desconocido');--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "availability_status" "availability_status" DEFAULT 'desconocido' NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_listings_availability_status" ON "listings" USING btree ("availability_status");