-- Model-output: Claude Opus 5.5

-- The distinct dates written as YYYY-MM-DD in body, alone or inside e.g.
-- 2026-10-30T15:00Z or <time datetime="2026-10-30">; times of day are not
-- extracted. A digit directly before or after makes it part of some longer
-- number instead. Impossible dates such as 2026-02-30 and 0000-01-01 are
-- skipped, never raised, because raising would refuse to save the note.
CREATE FUNCTION extract_dates(body text) RETURNS SETOF date
	LANGUAGE SQL
	IMMUTABLE
	STRICT
BEGIN ATOMIC
	SELECT DISTINCT candidate.d
	FROM
		regexp_matches(body, '(?<![0-9])((?!0000)[0-9]{4})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])(?![0-9])', 'g') AS m,
		-- Day 31 of a 30-day month spills into the next month, which the WHERE rejects
		LATERAL (SELECT make_date(m[1]::int, m[2]::int, 1) + (m[3]::int - 1) AS d) AS candidate
	WHERE extract(month FROM candidate.d) = m[2]::int;
END;



-- A date which a note's body mentions, for the agenda. Written only by the
-- notes_refresh_date_mentions trigger below, so the rows always match the
-- current body; to rebuild them all after changing extract_dates:
--
--   DELETE FROM date_mentions;
--   INSERT INTO date_mentions SELECT id, d FROM notes, extract_dates(body) AS d;
--
-- Deleted along with the note. Deliberately no history: notes_history has
-- the bodies to derive it from.
CREATE TABLE date_mentions (
	note_id  int   NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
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

CREATE FUNCTION refresh_date_mentions() RETURNS trigger AS $$
BEGIN
	DELETE FROM pkm.date_mentions WHERE note_id = NEW.id;
	INSERT INTO pkm.date_mentions (note_id, date)
		SELECT NEW.id, d FROM pkm.extract_dates(NEW.body) AS d;
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER notes_refresh_date_mentions
	AFTER INSERT OR UPDATE OF body ON notes
	FOR EACH ROW
	EXECUTE FUNCTION refresh_date_mentions();
