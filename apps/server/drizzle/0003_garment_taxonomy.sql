ALTER TABLE "garments" DROP CONSTRAINT "garments_category_check";--> statement-breakpoint
ALTER TABLE "garments" ALTER COLUMN "category" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "garment_images" ADD COLUMN "cutout_key" text;--> statement-breakpoint
ALTER TABLE "garment_images" ADD COLUMN "cutout_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "garments" ADD COLUMN "type" text;--> statement-breakpoint
ALTER TABLE "garments" ADD COLUMN "tags_confirmed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Data migration to the V1 taxonomy (docs/PRODUCT.md), written by hand between the generated statements: it runs
-- after the new columns exist and before the new checks. Every migrated garment keeps tags_confirmed = false (the
-- column default), so the user reviews its tags again. Legacy values with no V1 equivalent are dropped.
--   category: top, bottom, layer unchanged; dress -> one-piece; ethnic -> null, with style = indian.
--   color (free text) -> primaryColour when it names a V1 colour; pattern: solid/plain -> solid, anything else -> print;
--   material -> fabric when it names a V1 fabric; occasions: college -> college-day, festive -> festival,
--   weekend -> hangout (everyday, evening and formal have no equivalent). Each value keeps its source.
UPDATE "garments" AS g SET
	"attributes" = m."attributes",
	"category" = CASE g."category" WHEN 'dress' THEN 'one-piece' WHEN 'ethnic' THEN NULL ELSE g."category" END
FROM (
	SELECT "id", jsonb_strip_nulls(jsonb_build_object(
		'style', CASE WHEN "category" = 'ethnic' THEN jsonb_build_object('value', 'indian', 'source', 'user') END,
		'primaryColour', CASE WHEN colour IS NOT NULL THEN jsonb_build_object('value', colour, 'source', "attributes"->'color'->>'source') END,
		'pattern', CASE WHEN pattern IS NOT NULL THEN jsonb_build_object('value', pattern, 'source', "attributes"->'pattern'->>'source') END,
		'fabric', CASE WHEN fabric IS NOT NULL THEN jsonb_build_object('value', fabric, 'source', "attributes"->'material'->>'source') END,
		'occasions', CASE WHEN occasions IS NOT NULL THEN jsonb_build_object('value', occasions, 'source', "attributes"->'occasions'->>'source') END
	)) AS "attributes"
	FROM (
		SELECT "id", "category", "attributes",
			CASE
				WHEN c IN ('white', 'cream', 'beige', 'brown', 'black', 'grey', 'navy', 'blue', 'denim-blue', 'sky-blue', 'teal', 'green', 'olive', 'mustard', 'orange', 'rust', 'red', 'maroon', 'pink', 'peach', 'plum', 'gold', 'silver', 'multicolour') THEN c
				WHEN c = 'gray' THEN 'grey'
				WHEN c IN ('multi', 'multicolor', 'multi-colour', 'multi-color', 'multicoloured', 'multicolored') THEN 'multicolour'
			END AS colour,
			CASE WHEN p IS NULL OR p = '' THEN NULL WHEN p IN ('solid', 'plain') THEN 'solid' ELSE 'print' END AS pattern,
			CASE
				WHEN f IN ('cotton', 'linen', 'denim', 'silk', 'wool', 'synthetic', 'blend') THEN f
				WHEN f IN ('polyester', 'nylon', 'acrylic') THEN 'synthetic'
			END AS fabric,
			(
				SELECT jsonb_agg(DISTINCT o ORDER BY o) FROM (
					SELECT CASE e WHEN 'college' THEN 'college-day' WHEN 'festive' THEN 'festival' WHEN 'weekend' THEN 'hangout' END AS o
					FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof("attributes"->'occasions'->'value') = 'array' THEN "attributes"->'occasions'->'value' ELSE '[]'::jsonb END) AS e
				) AS mapped WHERE o IS NOT NULL
			) AS occasions
		FROM (
			SELECT "id", "category", "attributes",
				regexp_replace(lower(trim("attributes"->'color'->>'value')), '\s+', '-', 'g') AS c,
				lower(trim("attributes"->'pattern'->>'value')) AS p,
				lower(trim("attributes"->'material'->>'value')) AS f
			FROM "garments"
		) AS raw
	) AS legacy
) AS m
WHERE g."id" = m."id";--> statement-breakpoint
-- Stored suggestions have the old shape and would be returned as the cached answer for their photo: retire them, so
-- asking again reads the photo with the new prompt. The rows stay as the cost log.
UPDATE "garment_suggestion_requests" SET "status" = 'failed', "failure_category" = 'superseded', "completed_at" = coalesce("completed_at", now()) WHERE "status" IN ('pending', 'succeeded');--> statement-breakpoint
ALTER TABLE "garment_images" ADD CONSTRAINT "garment_images_cutout_status_check" CHECK (cutout_status in ('pending', 'done', 'failed', 'use-original'));--> statement-breakpoint
ALTER TABLE "garments" ADD CONSTRAINT "garments_type_check" CHECK (type is null or coalesce((category = 'top' and type in ('t-shirt', 'shirt', 'polo', 'top-blouse', 'crop-top', 'tank-top', 'sweater', 'sweatshirt', 'hoodie', 'kurta-kurti', 'ethnic-blouse', 'other')) or (category = 'bottom' and type in ('jeans', 'trousers', 'chinos', 'cargo-pants', 'joggers-track-pants', 'shorts', 'skirt', 'leggings', 'palazzo', 'salwar-churidar', 'dhoti-pants', 'other')) or (category = 'one-piece' and type in ('dress', 'jumpsuit', 'dungarees', 'saree', 'lehenga-set', 'other')) or (category = 'layer' and type in ('jacket', 'denim-jacket', 'blazer', 'overshirt-shacket', 'cardigan', 'coat', 'nehru-jacket', 'shrug', 'other')) or (category = 'drape' and type in ('dupatta', 'stole-scarf', 'other')), false));--> statement-breakpoint
ALTER TABLE "garments" ADD CONSTRAINT "garments_confirmed_category_check" CHECK (category is not null or not tags_confirmed);--> statement-breakpoint
ALTER TABLE "garments" ADD CONSTRAINT "garments_category_check" CHECK (category in ('top', 'bottom', 'one-piece', 'layer', 'drape'));