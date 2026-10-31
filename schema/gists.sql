-- Model-output: Claude Opus 5.5

-- A GitHub gist which the owner imported, and the note it became, the first
-- of a thread which the gist's comments continue. Kept whole as GitHub's API
-- gave it, so that the note can link to the gist, and so that importing the
-- gist again continues its thread, wherever the note was moved. A row may be
-- deleted, with its comments' rows, which lets a later import bring the gist
-- and its comments back as a new thread.
CREATE TABLE gists (
	-- The user who imported it
	owner_id  bigint  NOT NULL REFERENCES users (id),
	-- GitHub's id for the gist, as in its URL: hex, or for the oldest gists, decimal, such as 220583
	id        text    NOT NULL CHECK (id ~ '\A[0-9a-f]{1,40}\Z'),
	-- The note it was imported as, even once deleted; NULL once that note's row is
	-- removed, so that importing the gist again doesn't bring it back
	note_id   int,
	-- The gist object from GitHub's API, with the whole of each file's content
	gist      jsonb   NOT NULL,
	-- Its page, e.g. https://gist.github.com/someone/c5e71df6…, which a note
	-- links to; kept apart so that the link doesn't read a gist of big files
	html_url  text    NOT NULL GENERATED ALWAYS AS (gist ->> 'html_url') STORED CHECK (html_url ~ '\Ahttps://gist\.github\.com/\S+\Z'),

	CHECK ((gist ->> 'id') IS NOT DISTINCT FROM id),
	FOREIGN KEY (owner_id, note_id) REFERENCES notes (owner_id, id) ON DELETE SET NULL (note_id),
	PRIMARY KEY (owner_id, id)
);

-- For the gist a note came from, and for removing a note's row
CREATE UNIQUE INDEX gists_note_id_index ON gists (note_id);

CREATE TRIGGER gists_check_insert
	BEFORE INSERT ON gists
	FOR EACH ROW
	WHEN (NEW.note_id IS NULL)
	EXECUTE FUNCTION raise_exception('a new gist must have a note');

CREATE TRIGGER gists_check_update
	BEFORE UPDATE ON gists
	FOR EACH ROW
	WHEN (
		OLD.owner_id != NEW.owner_id OR
		OLD.id       != NEW.id       OR
		OLD.gist     != NEW.gist     OR
		(OLD.note_id IS DISTINCT FROM NEW.note_id AND NEW.note_id IS NOT NULL)
	)
	EXECUTE FUNCTION raise_exception('cannot change owner_id, id, or gist, or note_id except to NULL');

CREATE TRIGGER gists_forbid_truncate
	BEFORE TRUNCATE ON gists
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE gists CLUSTER ON gists_pkey;



-- A comment on an imported gist, and the note it became, in the gist's
-- thread. Kept whole as GitHub's API gave it, so that the note can link to the
-- comment, and so that importing the gist again skips the comments imported.
CREATE TABLE gist_comments (
	owner_id  bigint  NOT NULL,
	gist_id   text    NOT NULL,
	-- GitHub's id for the comment, as in its URL's #gistcomment-<id>
	id        bigint  NOT NULL CHECK (id >= 1),
	-- The note it was imported as, even once deleted; NULL once that note's row is
	-- removed, so that importing the gist again doesn't bring it back
	note_id   int,
	-- The comment object from GitHub's API
	comment   jsonb   NOT NULL,

	CHECK ((comment ->> 'id') IS NOT DISTINCT FROM id::text),
	FOREIGN KEY (owner_id, gist_id) REFERENCES gists (owner_id, id) ON DELETE CASCADE,
	FOREIGN KEY (owner_id, note_id) REFERENCES notes (owner_id, id) ON DELETE SET NULL (note_id),
	PRIMARY KEY (owner_id, id)
);

-- For the comment a note came from, and for removing a note's row
CREATE UNIQUE INDEX gist_comments_note_id_index ON gist_comments (note_id);

-- For a gist's comments, and for deleting a gist
CREATE INDEX gist_comments_owner_id_gist_id_index ON gist_comments (owner_id, gist_id);

CREATE TRIGGER gist_comments_check_insert
	BEFORE INSERT ON gist_comments
	FOR EACH ROW
	WHEN (NEW.note_id IS NULL)
	EXECUTE FUNCTION raise_exception('a new comment must have a note');

CREATE TRIGGER gist_comments_check_update
	BEFORE UPDATE ON gist_comments
	FOR EACH ROW
	WHEN (
		OLD.owner_id != NEW.owner_id OR
		OLD.gist_id  != NEW.gist_id  OR
		OLD.id       != NEW.id       OR
		OLD.comment  != NEW.comment  OR
		(OLD.note_id IS DISTINCT FROM NEW.note_id AND NEW.note_id IS NOT NULL)
	)
	EXECUTE FUNCTION raise_exception('cannot change owner_id, gist_id, id, or comment, or note_id except to NULL');

CREATE TRIGGER gist_comments_forbid_truncate
	BEFORE TRUNCATE ON gist_comments
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE gist_comments CLUSTER ON gist_comments_owner_id_gist_id_index;
