ALTER TABLE "orders" ADD COLUMN "idempotency_key" VARCHAR(255);
UPDATE "orders" SET "idempotency_key" = 'legacy-' || "id"::text WHERE "idempotency_key" IS NULL;
ALTER TABLE "orders" ALTER COLUMN "idempotency_key" SET NOT NULL;
CREATE UNIQUE INDEX "orders_customer_id_idempotency_key_key" ON "orders"("customer_id", "idempotency_key");
