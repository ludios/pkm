-- Model-output: Claude Opus 5.5

-- The application has scanned a revision of a note for dates, and put what
-- it found into date_mentions in the same transaction. Together they cache
-- the agenda: readers join on notes.revision = note_revision, so a note's
-- dates are missing between an edit and the scan of its new revision, and
-- scans of earlier revisions are ignored until the application deletes
-- them; readers skip deleted notes too. The notes which aren't deleted and
-- have no scan of their current revision are the queue. To rescan after
-- improving the extractor, replace the scans with an older scan_time,
-- deleting and inserting each in one transaction, so the agenda keeps the
-- old dates meanwhile.
--
-- Deliberately no foreign key to notes (id, revision): it would make revision
-- a key column, so every edit would take the row lock which conflicts with
-- every foreign key check on the note, such as for each viewing.
CREATE TABLE date_scans (
	note_id        int          NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
	-- At most the note's current revision, checked by date_scans_check_revision
	note_revision  int          NOT NULL CHECK (note_revision >= 1 AND note_revision < 1000000000),
	scan_time      timestamptz  NOT NULL DEFAULT now(),

	PRIMARY KEY (note_id, note_revision)
);

-- A scan labeled with a revision the note hasn't reached would be taken as
-- that revision's dates once the note reached it
CREATE OR REPLACE FUNCTION check_date_scan_revision() RETURNS trigger AS $$
DECLARE
	current_revision int;
BEGIN
	SELECT revision INTO current_revision FROM pkm.notes WHERE id = NEW.note_id;
	IF NEW.note_revision > current_revision THEN
		RAISE EXCEPTION 'note % is only at revision %', NEW.note_id, current_revision;
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER date_scans_check_revision
	BEFORE INSERT ON date_scans
	FOR EACH ROW
	EXECUTE FUNCTION check_date_scan_revision();

CREATE TRIGGER date_scans_check_update
	BEFORE UPDATE ON date_scans
	FOR EACH ROW
	EXECUTE FUNCTION raise_exception('cannot change row');

CREATE TRIGGER date_scans_forbid_truncate
	BEFORE TRUNCATE ON date_scans
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE date_scans CLUSTER ON date_scans_pkey;



-- A date which a scan found in its revision of the note. Deleted along with
-- the scan.
CREATE TABLE date_mentions (
	note_id        int   NOT NULL,
	note_revision  int   NOT NULL,
	-- A calendar date the note refers to, as the application's extractor read it
	date           date  NOT NULL,

	FOREIGN KEY (note_id, note_revision) REFERENCES date_scans (note_id, note_revision) ON DELETE CASCADE,
	PRIMARY KEY (note_id, note_revision, date)
);

-- For the agenda: the mentions in a range of dates
CREATE INDEX date_mentions_date_index ON date_mentions (date, note_id, note_revision);

CREATE TRIGGER date_mentions_check_update
	BEFORE UPDATE ON date_mentions
	FOR EACH ROW
	EXECUTE FUNCTION raise_exception('cannot change row');

CREATE TRIGGER date_mentions_forbid_truncate
	BEFORE TRUNCATE ON date_mentions
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE date_mentions CLUSTER ON date_mentions_date_index;
