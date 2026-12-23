-- Database-enforced invariants for rider dispatch.
CREATE UNIQUE INDEX "rider_assignments_one_active_order_key"
  ON "rider_assignments"("order_id") WHERE "is_active" = true;

ALTER TABLE "riders" ADD CONSTRAINT "riders_assignment_capacity_check"
  CHECK ("active_assignment_count" >= 0 AND "active_assignment_count" <= "carrying_capacity");
