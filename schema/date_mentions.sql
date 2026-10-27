-- Model-output: Claude Opus 5.5

-- The application has scanned a note's current revision for dates, and put
-- what it found into date_mentions. Together they cache the agenda: a change
-- to the note deletes its scan, so the cache may lack a note's dates until
-- the application rescans it, but never has dates from an earlier revision.
-- A note with no row here is waiting to be scanned. To rescan after
-- improving the extractor, delete the rows with an older scan_time.
CREATE TABLE date_scans (
	note_id        int          PRIMARY KEY,
	-- The revision which was scanned; the foreign key rejects the scan if the
	-- note was changed while the application was scanning it
	note_revision  int          NOT NULL,
	scan_time      timestamptz  NOT NULL DEFAULT now(),

	FOREIGN KEY (note_id, note_revision) REFERENCES notes (id, revision) ON DELETE CASCADE
);

CREATE TRIGGER date_scans_check_update
	BEFORE UPDATE ON date_scans
	FOR EACH ROW
	EXECUTE FUNCTION raise_exception('cannot change row');

CREATE TRIGGER date_scans_forbid_truncate
	BEFORE TRUNCATE ON date_scans
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE date_scans CLUSTER ON date_scans_pkey;

CREATE OR REPLACE FUNCTION forget_date_scan() RETURNS trigger AS $$
BEGIN
	-- Changing revision will need this lock anyway. Taking it now waits for a
	-- scan being written, whose foreign key check holds a KEY SHARE lock, to
	-- commit, so that the DELETE sees it rather than leaving it to fail the
	-- foreign key at the end of the UPDATE.
	PERFORM FROM pkm.notes WHERE id = OLD.id FOR UPDATE;
	DELETE FROM pkm.date_scans WHERE note_id = OLD.id;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- BEFORE, so the scan of the old revision is gone by the time the foreign
-- key checks for rows still naming it
CREATE TRIGGER notes_forget_date_scan
	BEFORE UPDATE OF format, body ON notes
	FOR EACH ROW
	WHEN (OLD.format != NEW.format OR OLD.body != NEW.body)
	EXECUTE FUNCTION forget_date_scan();



-- A date which a scan found in its note. Deleted along with the scan.
CREATE TABLE date_mentions (
	note_id  int   NOT NULL REFERENCES date_scans (note_id) ON DELETE CASCADE,
	-- A calendar date the note refers to, as the application's extractor read it
	date     date  NOT NULL,

	PRIMARY KEY (note_id, date)
);

-- For the agenda: the mentions in a range of dates
CREATE INDEX date_mentions_date_note_id_index ON date_mentions (date, note_id);

CREATE TRIGGER date_mentions_check_update
	BEFORE UPDATE ON date_mentions
	FOR EACH ROW
	EXECUTE FUNCTION raise_exception('cannot change row');

CREATE TRIGGER date_mentions_forbid_truncate
	BEFORE TRUNCATE ON date_mentions
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE date_mentions CLUSTER ON date_mentions_date_note_id_index;
