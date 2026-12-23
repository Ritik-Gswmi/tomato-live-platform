-- Keep the cached active count in sync with assignment rows, even when a
-- writer bypasses DispatchService. The conditional UPDATE is the capacity
-- reservation: concurrent inserts serialize on the rider row.
CREATE OR REPLACE FUNCTION reserve_rider_assignment_capacity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.is_active THEN
    UPDATE riders
       SET active_assignment_count = active_assignment_count + 1
     WHERE id = NEW.rider_id
       AND active_assignment_count < carrying_capacity;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'rider has no available assignment capacity'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER rider_assignment_reserve_capacity
BEFORE INSERT ON rider_assignments
FOR EACH ROW EXECUTE FUNCTION reserve_rider_assignment_capacity();

CREATE OR REPLACE FUNCTION release_rider_assignment_capacity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.is_active AND NOT NEW.is_active THEN
    UPDATE riders
       SET active_assignment_count = active_assignment_count - 1
     WHERE id = OLD.rider_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER rider_assignment_release_capacity
AFTER UPDATE OF is_active ON rider_assignments
FOR EACH ROW EXECUTE FUNCTION release_rider_assignment_capacity();
