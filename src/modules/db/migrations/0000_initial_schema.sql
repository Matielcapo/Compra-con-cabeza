CREATE EXTENSION IF NOT EXISTS postgis;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pgcrypto;--> statement-breakpoint
CREATE TYPE "public"."classification_status" AS ENUM('clasificado', 'pendiente_clasificacion');--> statement-breakpoint
CREATE TYPE "public"."data_origin" AS ENUM('real', 'prueba');--> statement-breakpoint
CREATE TYPE "public"."delivery_modality" AS ENUM('envio', 'retiro_en_local');--> statement-breakpoint
CREATE TYPE "public"."product_relation_type" AS ENUM('equivalente', 'alternativa');--> statement-breakpoint
CREATE TYPE "public"."shipping_cost_type" AS ENUM('tarifa_publicada', 'envio_gratis_confirmado', 'no_informado', 'estimacion_fundamentada');--> statement-breakpoint
CREATE TYPE "public"."source_status" AS ENUM('activo', 'pausado', 'inactivo', 'error');--> statement-breakpoint
CREATE TYPE "public"."verification_status" AS ENUM('verificado', 'no_verificado', 'desactualizado');--> statement-breakpoint
CREATE TABLE "connectors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"version" text NOT NULL,
	"protocol" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merchant_branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"name" text,
	"address_line" text,
	"locality" text,
	"province" text,
	"postal_code" text,
	"country_code" text DEFAULT 'AR' NOT NULL,
	"location" geometry(Point, 4326),
	"coverage_radius_meters" integer,
	"raw_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_merchant_branches_coverage_radius_positive" CHECK ("merchant_branches"."coverage_radius_meters" IS NULL OR "merchant_branches"."coverage_radius_meters" >= 0)
);
--> statement-breakpoint
CREATE TABLE "merchants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid,
	"external_ref" text,
	"name" text NOT NULL,
	"legal_name" text,
	"tax_id" text,
	"website_url" text,
	"raw_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"establishment_type" text,
	"classification_status" "classification_status" DEFAULT 'pendiente_clasificacion' NOT NULL,
	"classification_confidence" numeric(5, 4),
	"manual_establishment_type" text,
	"manual_override_at" timestamp with time zone,
	"manual_override_notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_merchants_classification_confidence_range" CHECK ("merchants"."classification_confidence" IS NULL OR ("merchants"."classification_confidence" >= 0 AND "merchants"."classification_confidence" <= 1))
);
--> statement-breakpoint
CREATE TABLE "sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connector_id" uuid NOT NULL,
	"name" text NOT NULL,
	"source_type" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "source_status" DEFAULT 'activo' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_relations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"related_product_id" uuid NOT NULL,
	"relation_type" "product_relation_type" NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_product_relations_not_self" CHECK ("product_relations"."product_id" <> "product_relations"."related_product_id")
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"category" text,
	"product_type" text,
	"brand" text,
	"presentation_unit" text,
	"quantity" numeric(12, 4),
	"attributes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"search_vector" tsvector GENERATED ALWAYS AS (to_tsvector('spanish', coalesce(name, '') || ' ' || coalesce(brand, '') || ' ' || coalesce(category, '') || ' ' || coalesce(product_type, '') || ' ' || coalesce(presentation_unit, ''))) STORED NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_products_quantity_positive" CHECK ("products"."quantity" IS NULL OR "products"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"merchant_branch_id" uuid,
	"source_id" uuid NOT NULL,
	"product_id" uuid,
	"external_id" text,
	"raw_title" text NOT NULL,
	"raw_description" text,
	"raw_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_url" text,
	"unit_price" numeric(14, 2) NOT NULL,
	"currency" text DEFAULT 'ARS' NOT NULL,
	"origen" "data_origin" NOT NULL,
	"verificacion" "verification_status" NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"search_vector" tsvector GENERATED ALWAYS AS (to_tsvector('spanish', coalesce(raw_title, '') || ' ' || coalesce(raw_description, ''))) STORED NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_listings_unit_price_non_negative" CHECK ("listings"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "price_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_id" uuid NOT NULL,
	"product_id" uuid,
	"source_id" uuid NOT NULL,
	"price" numeric(14, 2) NOT NULL,
	"currency" text DEFAULT 'ARS' NOT NULL,
	"origen" "data_origin" NOT NULL,
	"verificacion" "verification_status" NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_price_history_price_non_negative" CHECK ("price_history"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "shipping_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"listing_id" uuid,
	"merchant_branch_id" uuid,
	"modality" "delivery_modality" NOT NULL,
	"cost_type" "shipping_cost_type" NOT NULL,
	"cost" numeric(14, 2),
	"currency" text DEFAULT 'ARS' NOT NULL,
	"estimation_method" text,
	"min_order_amount" numeric(14, 2),
	"notes" text,
	"raw_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_shipping_options_cost_non_negative" CHECK ("shipping_options"."cost" IS NULL OR "shipping_options"."cost" >= 0),
	CONSTRAINT "chk_shipping_options_cost_null_when_uninformed" CHECK ("shipping_options"."cost_type" <> 'no_informado' OR "shipping_options"."cost" IS NULL),
	CONSTRAINT "chk_shipping_options_cost_required_when_published" CHECK ("shipping_options"."cost_type" <> 'tarifa_publicada' OR "shipping_options"."cost" IS NOT NULL),
	CONSTRAINT "chk_shipping_options_free_shipping_zero_or_null" CHECK ("shipping_options"."cost_type" <> 'envio_gratis_confirmado' OR ("shipping_options"."cost" IS NULL OR "shipping_options"."cost" = 0)),
	CONSTRAINT "chk_shipping_options_estimation_method_required" CHECK ("shipping_options"."cost_type" <> 'estimacion_fundamentada' OR ("shipping_options"."estimation_method" IS NOT NULL AND length(btrim("shipping_options"."estimation_method")) > 0)),
	CONSTRAINT "chk_shipping_options_min_order_non_negative" CHECK ("shipping_options"."min_order_amount" IS NULL OR "shipping_options"."min_order_amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "volume_price_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_id" uuid NOT NULL,
	"min_quantity" integer NOT NULL,
	"max_quantity" integer,
	"unit_price" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_volume_price_tiers_min_qty_positive" CHECK ("volume_price_tiers"."min_quantity" >= 1),
	CONSTRAINT "chk_volume_price_tiers_max_gte_min" CHECK ("volume_price_tiers"."max_quantity" IS NULL OR "volume_price_tiers"."max_quantity" >= "volume_price_tiers"."min_quantity"),
	CONSTRAINT "chk_volume_price_tiers_unit_price_non_negative" CHECK ("volume_price_tiers"."unit_price" >= 0)
);
--> statement-breakpoint
ALTER TABLE "merchant_branches" ADD CONSTRAINT "merchant_branches_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "sources_connector_id_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."connectors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_relations" ADD CONSTRAINT "product_relations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_relations" ADD CONSTRAINT "product_relations_related_product_id_products_id_fk" FOREIGN KEY ("related_product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_merchant_branch_id_merchant_branches_id_fk" FOREIGN KEY ("merchant_branch_id") REFERENCES "public"."merchant_branches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_history" ADD CONSTRAINT "price_history_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_options" ADD CONSTRAINT "shipping_options_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_options" ADD CONSTRAINT "shipping_options_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipping_options" ADD CONSTRAINT "shipping_options_merchant_branch_id_merchant_branches_id_fk" FOREIGN KEY ("merchant_branch_id") REFERENCES "public"."merchant_branches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "volume_price_tiers" ADD CONSTRAINT "volume_price_tiers_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_connectors_key" ON "connectors" USING btree ("key");--> statement-breakpoint
CREATE INDEX "idx_connectors_protocol" ON "connectors" USING btree ("protocol");--> statement-breakpoint
CREATE INDEX "idx_connectors_is_active" ON "connectors" USING btree ("is_active");--> statement-breakpoint
CREATE INDEX "idx_merchant_branches_merchant_id" ON "merchant_branches" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "idx_merchant_branches_locality" ON "merchant_branches" USING btree ("locality");--> statement-breakpoint
CREATE INDEX "idx_merchant_branches_location_gist" ON "merchant_branches" USING gist ("location");--> statement-breakpoint
CREATE INDEX "idx_merchants_source_id" ON "merchants" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "idx_merchants_classification_status" ON "merchants" USING btree ("classification_status");--> statement-breakpoint
CREATE INDEX "idx_merchants_establishment_type" ON "merchants" USING btree ("establishment_type");--> statement-breakpoint
CREATE INDEX "idx_merchants_is_active" ON "merchants" USING btree ("is_active");--> statement-breakpoint
CREATE INDEX "idx_sources_connector_id" ON "sources" USING btree ("connector_id");--> statement-breakpoint
CREATE INDEX "idx_sources_status" ON "sources" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_sources_source_type" ON "sources" USING btree ("source_type");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_product_relations_pair_type" ON "product_relations" USING btree ("product_id","related_product_id","relation_type");--> statement-breakpoint
CREATE INDEX "idx_product_relations_related_product_id" ON "product_relations" USING btree ("related_product_id");--> statement-breakpoint
CREATE INDEX "idx_products_category" ON "products" USING btree ("category");--> statement-breakpoint
CREATE INDEX "idx_products_brand" ON "products" USING btree ("brand");--> statement-breakpoint
CREATE INDEX "idx_products_product_type" ON "products" USING btree ("product_type");--> statement-breakpoint
CREATE INDEX "idx_products_search_vector_gin" ON "products" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "idx_listings_merchant_id" ON "listings" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "idx_listings_merchant_branch_id" ON "listings" USING btree ("merchant_branch_id");--> statement-breakpoint
CREATE INDEX "idx_listings_source_id" ON "listings" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "idx_listings_product_id" ON "listings" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "idx_listings_origen_verificacion" ON "listings" USING btree ("origen","verificacion");--> statement-breakpoint
CREATE INDEX "idx_listings_observed_at" ON "listings" USING btree ("observed_at");--> statement-breakpoint
CREATE INDEX "idx_listings_search_vector_gin" ON "listings" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "idx_price_history_listing_recorded_at" ON "price_history" USING btree ("listing_id","recorded_at");--> statement-breakpoint
CREATE INDEX "idx_price_history_product_recorded_at" ON "price_history" USING btree ("product_id","recorded_at");--> statement-breakpoint
CREATE INDEX "idx_price_history_source_id" ON "price_history" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "idx_price_history_origen_verificacion" ON "price_history" USING btree ("origen","verificacion");--> statement-breakpoint
CREATE INDEX "idx_shipping_options_merchant_id" ON "shipping_options" USING btree ("merchant_id");--> statement-breakpoint
CREATE INDEX "idx_shipping_options_listing_id" ON "shipping_options" USING btree ("listing_id");--> statement-breakpoint
CREATE INDEX "idx_shipping_options_modality_cost_type" ON "shipping_options" USING btree ("modality","cost_type");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_volume_price_tiers_listing_min_qty" ON "volume_price_tiers" USING btree ("listing_id","min_quantity");