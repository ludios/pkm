-- Model-output: Claude Opus 5.5

-- A note a user wrote, edited in place; notes_history keeps every earlier
-- version, so notes__as_of(t) shows a note as it was at time t. A note may
-- be deleted; its versions remain in notes_history.
--
-- A note transcludes another by containing that note's URL in its body, as
-- a tweet quotes another by containing its URL. Deliberately no table of
-- transclusions: the URL is the reference, resolved when rendering, and a
-- URL to a missing note renders as unavailable rather than failing the save.
-- If backlinks are needed, derive a table from body as date_mentions is.
CREATE TABLE notes (
	-- Limit of 1B can be raised if needed
	-- Appears in transclusion URLs, so must never be reused
	id          int          GENERATED ALWAYS AS IDENTITY PRIMARY KEY CHECK (id >= 1 AND id < 1000000000),
	-- The user the note belongs to
	owner_id    bigint       NOT NULL REFERENCES users (id),
	-- When the note was written; a note imported from elsewhere keeps the time it was written there
	birth_time  timestamptz  NOT NULL DEFAULT now(),

	-- How to render body. 'html' is a fragment stored as entered, so it must be sanitized when rendered.
	format      text         NOT NULL CHECK (format IN ('text', 'markdown', 'html')),
	-- Limit of 16 MiB can be raised if needed
	body        text         NOT NULL CHECK (octet_length(body) <= 16777216)
);
SELECT periods.add_system_time_period('notes', 'row_start', 'row_end');
SELECT periods.add_system_versioning('notes');

-- For notes__as_of(t) joined by id, e.g. the version shown at a viewing
CREATE INDEX notes_history_id_row_end_index ON notes_history (id, row_end);

-- For each owner's timeline of notes
CREATE INDEX notes_owner_id_birth_time_index ON notes (owner_id, birth_time);

CREATE TRIGGER notes_check_update
	BEFORE UPDATE ON notes
	FOR EACH ROW
	WHEN (
		OLD.id         != NEW.id         OR
		OLD.owner_id   != NEW.owner_id   OR
		OLD.birth_time != NEW.birth_time
	)
	EXECUTE FUNCTION raise_exception('cannot change id, owner_id, or birth_time');

CREATE TRIGGER notes_forbid_truncate
	BEFORE TRUNCATE ON notes
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE notes CLUSTER ON notes_pkey;
