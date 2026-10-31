-- Model-output: Claude Opus 5.5

-- A tweet from an archive which Twitter made of the owner's account, and the
-- note it was imported as. Kept whole, so that what the archive says about it
-- (its media, the tweet it replied to) survives; so that a link to the tweet,
-- in any of the owner's notes, can show the note; and so that importing a
-- later archive skips the tweets already imported. A retweet is a tweet too.
-- A row may be deleted, which lets a later import bring its tweet back.
--
-- Deliberately no rows for the archive's deleted-tweets.js: the owner
-- deleted those, mostly seconds after posting, to post them again.
CREATE TABLE tweets (
	-- The user whose archive it came from
	owner_id  bigint  NOT NULL REFERENCES users (id),
	-- Twitter's id for the tweet, as in its URL
	id        bigint  NOT NULL CHECK (id >= 1),
	-- The note it was imported as, even once deleted; NULL once that note's row is
	-- removed, so that importing a later archive doesn't bring it back
	note_id   int,
	-- The tweet object from the archive's data/tweets.js, as it was there
	tweet     jsonb   NOT NULL,

	CHECK ((tweet ->> 'id_str') IS NOT DISTINCT FROM id::text),
	FOREIGN KEY (owner_id, note_id) REFERENCES notes (owner_id, id) ON DELETE SET NULL (note_id),
	PRIMARY KEY (owner_id, id)
);

-- For the tweet a note came from, and for removing a note's row
CREATE UNIQUE INDEX tweets_note_id_index ON tweets (note_id);

CREATE TRIGGER tweets_check_insert
	BEFORE INSERT ON tweets
	FOR EACH ROW
	WHEN (NEW.note_id IS NULL)
	EXECUTE FUNCTION raise_exception('a new tweet must have a note');

CREATE TRIGGER tweets_check_update
	BEFORE UPDATE ON tweets
	FOR EACH ROW
	WHEN (
		OLD.owner_id != NEW.owner_id OR
		OLD.id       != NEW.id       OR
		OLD.tweet    != NEW.tweet    OR
		(OLD.note_id IS DISTINCT FROM NEW.note_id AND NEW.note_id IS NOT NULL)
	)
	EXECUTE FUNCTION raise_exception('cannot change owner_id, id, or tweet, or note_id except to NULL');

CREATE TRIGGER tweets_forbid_truncate
	BEFORE TRUNCATE ON tweets
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE tweets CLUSTER ON tweets_pkey;
