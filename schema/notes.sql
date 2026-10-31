-- Model-output: Claude Opus 5.5

-- A note a user wrote, edited in place; notes_history keeps every earlier
-- version, so notes__as_of(t) shows a note as it was at time t. Deleting a
-- note sets its delete_time rather than removing its row, so that its
-- replies still reply to it, and its thread stays in one piece.
--
-- A thread is a note and its replies, their replies, and so on. Deliberately
-- no thread id: it would have to be rewritten for every reply whenever a
-- note moves, and a thread is found by following parent_id.
--
-- A note transcludes another by containing that note's URL in its body, as
-- a tweet quotes another by containing its URL. Deliberately no table of
-- transclusions: the URL is the reference, resolved when rendering, and a
-- URL to a missing note renders as unavailable rather than failing the save.
-- If backlinks are needed, cache them per revision as date_mentions does.
CREATE TABLE notes (
	-- Limit of 1B can be raised if needed
	-- Appears in transclusion URLs, so must never be reused
	id          int          GENERATED ALWAYS AS IDENTITY PRIMARY KEY CHECK (id >= 1 AND id < 1000000000),
	-- The user the note belongs to
	owner_id    bigint       NOT NULL REFERENCES users (id),
	-- When the note was written; a note imported from elsewhere keeps the time it was written there
	birth_time  timestamptz  NOT NULL DEFAULT now(),
	-- The note this one replies to or continues, in the same thread and of the same owner;
	-- NULL for one which starts a thread or stands alone. A note may be moved to another
	-- thread, or out of one, taking its replies along; the notes_check_ancestors triggers
	-- keep it out of its own replies.
	parent_id   int,

	-- 1 for the note as inserted, then one more for each change to format or body;
	-- the notes_check_insert and notes_bump_revision triggers keep the application from choosing it
	revision    int          NOT NULL DEFAULT 1 CHECK (revision >= 1 AND revision < 1000000000),
	-- How to render body. 'html' is a fragment stored as entered, so it must be sanitized when rendered.
	format      text         NOT NULL CHECK (format IN ('text', 'markdown', 'html')),
	-- Limit of 16 MiB can be raised if needed
	body        text         NOT NULL CHECK (octet_length(body) <= 16777216),
	-- The agent which wrote this revision on the owner's behalf, e.g. 'claude'; NULL if
	-- the owner wrote it. Only the application knows who is writing, so every change to
	-- format or body must set it; it can't change otherwise.
	agent       text         CHECK (agent ~ '\A[a-z0-9]([-.a-z0-9]{0,62}[a-z0-9])?\Z'),

	-- When the owner deleted the note, or NULL. Every reader but a thread treats a
	-- deleted note as missing; a thread shows where it was, while a note below it isn't
	-- deleted. Setting it back to NULL undeletes the note.
	delete_time timestamptz,

	-- For the foreign keys which keep a thread, or a tweet and its note, within one owner
	UNIQUE (owner_id, id),
	FOREIGN KEY (owner_id, parent_id) REFERENCES notes (owner_id, id)
);
SELECT periods.add_system_time_period('notes', 'row_start', 'row_end');
SELECT periods.add_system_versioning('notes');

-- For finding an earlier revision, e.g. the one shown at a viewing. A revision
-- can have several rows here, one per update which changed neither format nor body.
CREATE INDEX notes_history_id_revision_index ON notes_history (id, revision);

-- For each owner's timeline of notes; id orders the notes inserted in one
-- transaction, which share birth_time, so the timeline can be paged by (birth_time, id)
CREATE INDEX notes_owner_id_birth_time_id_index ON notes (owner_id, birth_time, id);

-- For a note's replies, and for removing a note's row; most notes reply to none
CREATE INDEX notes_parent_id_index ON notes (parent_id) WHERE parent_id IS NOT NULL;

-- For finding notes by what their bodies contain, with ILIKE or ~: searches,
-- similar notes, and quoted-by. Only a term's letters and digits make
-- trigrams, and a word of them shorter than three makes some only beside
-- something else in the term, as in "(go)". A term which makes none, such as
-- go or ->, is found without the index.
CREATE INDEX notes_body_trgm_index ON notes USING gin (body public.gin_trgm_ops);

CREATE TRIGGER notes_check_update
	BEFORE UPDATE ON notes
	FOR EACH ROW
	WHEN (
		OLD.id         != NEW.id         OR
		OLD.owner_id   != NEW.owner_id   OR
		OLD.birth_time != NEW.birth_time
	)
	EXECUTE FUNCTION raise_exception('cannot change id, owner_id, or birth_time');

-- A deleted note stays as it was, unless it's undeleted
CREATE TRIGGER notes_check_deleted
	BEFORE UPDATE ON notes
	FOR EACH ROW
	WHEN (OLD.delete_time IS NOT NULL AND NEW.delete_time IS NOT NULL)
	EXECUTE FUNCTION raise_exception('cannot change a deleted note');

CREATE TRIGGER notes_check_insert
	BEFORE INSERT ON notes
	FOR EACH ROW
	WHEN (NEW.revision != 1)
	EXECUTE FUNCTION raise_exception('a new note must have revision 1');

-- A note may not be among its own ancestors, which would make a thread with
-- no first note. Runs after the statement, when all of its rows are visible,
-- so that rows inserted together can't form a cycle either.
CREATE OR REPLACE FUNCTION check_note_ancestors() RETURNS trigger AS $$
DECLARE
	ancestor_id int   := NEW.parent_id;
	seen        int[] := ARRAY[NEW.id];
BEGIN
	WHILE ancestor_id IS NOT NULL LOOP
		IF ancestor_id = NEW.id THEN
			RAISE EXCEPTION 'note % cannot be among its own replies', NEW.id;
		END IF;
		IF ancestor_id = ANY (seen) THEN
			RAISE EXCEPTION 'the notes above note % form a cycle', NEW.id;
		END IF;
		seen := seen || ancestor_id;
		IF TG_OP = 'UPDATE' THEN
			-- Two moves which each leave no cycle could together make one. FOR SHARE
			-- waits for a concurrent move of the ancestor and reads where it went, or
			-- under REPEATABLE READ fails rather than read where it was.
			SELECT parent_id INTO ancestor_id FROM pkm.notes WHERE id = ancestor_id FOR SHARE;
		ELSE
			-- No one else can see a new note, so no one else can move a note under it.
			SELECT parent_id INTO ancestor_id FROM pkm.notes WHERE id = ancestor_id;
		END IF;
	END LOOP;
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER notes_check_ancestors_insert
	AFTER INSERT ON notes
	FOR EACH ROW
	WHEN (NEW.parent_id IS NOT NULL)
	EXECUTE FUNCTION check_note_ancestors();

CREATE TRIGGER notes_check_ancestors_update
	AFTER UPDATE OF parent_id ON notes
	FOR EACH ROW
	WHEN (OLD.parent_id IS DISTINCT FROM NEW.parent_id AND NEW.parent_id IS NOT NULL)
	EXECUTE FUNCTION check_note_ancestors();

CREATE OR REPLACE FUNCTION bump_note_revision() RETURNS trigger AS $$
BEGIN
	IF NEW.revision IS DISTINCT FROM OLD.revision THEN
		RAISE EXCEPTION 'cannot change revision';
	END IF;
	IF NEW.format != OLD.format OR NEW.body != OLD.body THEN
		NEW.revision := OLD.revision + 1;
	ELSIF NEW.agent IS DISTINCT FROM OLD.agent THEN
		RAISE EXCEPTION 'cannot change agent without changing format or body';
	END IF;
	RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER notes_bump_revision
	BEFORE UPDATE ON notes
	FOR EACH ROW
	EXECUTE FUNCTION bump_note_revision();

CREATE TRIGGER notes_forbid_truncate
	BEFORE TRUNCATE ON notes
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE notes CLUSTER ON notes_pkey;
