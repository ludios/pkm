-- The order and the levels which an outline gave to a note's children, the notes
-- which reply to it. notes.parent_id says which notes those are: an id here whose
-- note has since moved elsewhere is ignored, and a child which isn't here comes after
-- the ones which are, by birth_time and id. The row is deleted when an outline
-- leaves the note without children.
-- Deliberately apart from notes: a reordering would otherwise put a copy of the
-- parent's body in notes_history. This table doesn't have a history, so
-- notes__as_of(t) shows what replied to what at t, but not in which order or at
-- which levels.
CREATE TABLE child_orders (
	parent_id       int    PRIMARY KEY REFERENCES notes (id) ON DELETE CASCADE,
	-- The children in order
	child_ids       int[]  NOT NULL CHECK (cardinality(child_ids) >= 1 AND array_ndims(child_ids) = 1),
	-- For each of child_ids, in the same order, how many levels are skipped between the
	-- parent and it: 1 for a level-3 heading directly under a level-1 one. Kept so that
	-- promoting a heading alone, which leaves its children at their levels, can be taken
	-- back by demoting it.
	skipped_levels  int[]  NOT NULL CHECK (array_position(skipped_levels, NULL) IS NULL AND 0 <= ALL (skipped_levels) AND 1000 > ALL (skipped_levels)),

	CHECK (cardinality(skipped_levels) = cardinality(child_ids))
);

-- Checks a list when it's written. A note which moves elsewhere later doesn't change
-- its old parent's row. A child deeper than the one before it would be that one's child.
CREATE OR REPLACE FUNCTION check_child_order() RETURNS trigger AS $$
BEGIN
	IF cardinality(NEW.child_ids) != (
		SELECT count(*) FROM pkm.notes WHERE id = ANY (NEW.child_ids) AND parent_id = NEW.parent_id
	) THEN
		RAISE EXCEPTION 'child_ids of note % must be ids of its children, each once', NEW.parent_id;
	END IF;
	IF NEW.skipped_levels IS DISTINCT FROM ARRAY(SELECT s FROM unnest(NEW.skipped_levels) AS s ORDER BY s DESC) THEN
		RAISE EXCEPTION 'a child of note % cannot skip more levels than the one before it', NEW.parent_id;
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER child_orders_check_children
	BEFORE INSERT OR UPDATE ON child_orders
	FOR EACH ROW
	EXECUTE FUNCTION check_child_order();

CREATE TRIGGER child_orders_check_update
	BEFORE UPDATE ON child_orders
	FOR EACH ROW
	WHEN (OLD.parent_id != NEW.parent_id)
	EXECUTE FUNCTION raise_exception('cannot change parent_id');

CREATE TRIGGER child_orders_forbid_truncate
	BEFORE TRUNCATE ON child_orders
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE child_orders CLUSTER ON child_orders_pkey;
