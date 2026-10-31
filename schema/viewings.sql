-- Model-output: Claude Opus 5.5

-- A note was on a user's screen. One row per note per way it was shown, so
-- a timeline page of 20 notes writes 20 rows, all with the same view_time.
-- A page which shows a note the same way twice, e.g. transcluded into two
-- notes, has one row; write with ON CONFLICT DO NOTHING. Deliberately no
-- session: logging out deletes it. Deleted along with the note's row. Rows
-- are many and never change, so no history, and columns are ordered by
-- size, 8-byte first, to avoid padding.
CREATE TABLE viewings (
	-- Who was shown the note
	viewer_id      bigint       NOT NULL REFERENCES users (id),
	-- When the note was shown; rows recorded together, as for one page, share it
	view_time      timestamptz  NOT NULL DEFAULT now(),
	note_id        int          NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
	-- The revision shown, read along with the body; its content is in
	-- notes_with_history. Not inferred from view_time: an edit which began
	-- before the viewing but committed after it has the earlier row_start.
	-- No foreign key, because notes holds only the current revision.
	note_revision  int          NOT NULL CHECK (note_revision >= 1 AND note_revision < 1000000000),
	-- Where the note was shown: 1 = its own page, 2 = a timeline, 3 = the agenda,
	-- 4 = transcluded into another note shown at the same view_time
	via            smallint     NOT NULL CHECK (via IN (1, 2, 3, 4)),

	PRIMARY KEY (viewer_id, view_time, note_id, via)
);

-- For a note's history of viewings, and for removing a note's row
CREATE INDEX viewings_note_id_view_time_index ON viewings (note_id, view_time);

CREATE TRIGGER viewings_check_update
	BEFORE UPDATE ON viewings
	FOR EACH ROW
	EXECUTE FUNCTION raise_exception('cannot change row');

CREATE TRIGGER viewings_forbid_truncate
	BEFORE TRUNCATE ON viewings
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE viewings CLUSTER ON viewings_pkey;
