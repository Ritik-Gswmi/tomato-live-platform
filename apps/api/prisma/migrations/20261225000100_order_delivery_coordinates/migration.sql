ALTER TABLE "orders"
  ADD COLUMN "delivery_latitude" DOUBLE PRECISION,
  ADD COLUMN "delivery_longitude" DOUBLE PRECISION;

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_delivery_coordinates_check"
  CHECK (
    ("delivery_latitude" IS NULL AND "delivery_longitude" IS NULL)
    OR (
      "delivery_latitude" BETWEEN -90 AND 90
      AND "delivery_latitude" IS NOT NULL
      AND "delivery_longitude" BETWEEN -180 AND 180
      AND "delivery_longitude" IS NOT NULL
    )
  );
