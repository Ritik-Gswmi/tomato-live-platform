CREATE TABLE "dispatch_outbox" (
  "id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "published_at" TIMESTAMPTZ(3),

  CONSTRAINT "dispatch_outbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "dispatch_outbox_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "dispatch_outbox_published_at_created_at_idx" ON "dispatch_outbox"("published_at", "created_at");
