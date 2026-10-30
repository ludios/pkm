-- Model-output: Claude Opus 5.5

-- A tweet from an archive which Twitter made of the owner's account, and the
-- note it was imported as. Kept whole, so that what the archive says about it
-- (its media, the tweet it replied to) survives; so that a link to the tweet,
-- in any note, can show the note; and so that importing a later archive
-- skips the tweets already imported. A retweet is a tweet too.
--
-- Deliberately no rows for the archive's deleted-tweets.js: the owner
-- deleted those, mostly seconds after posting, to post them again.
CREATE TABLE tweets (
	-- Twitter's id for the tweet, as in its URL
	id       bigint  PRIMARY KEY CHECK (id >= 1),
	-- The note it was imported as; NULL once that note is deleted, so that
	-- importing a later archive doesn't bring it back
	note_id  int     UNIQUE REFERENCES notes (id) ON DELETE SET NULL,
	-- The tweet object from the archive's data/tweets.js, as it was there
	tweet    jsonb   NOT NULL CHECK (tweet ->> 'id_str' = id::text)
);

CREATE TRIGGER tweets_check_update
	BEFORE UPDATE ON tweets
	FOR EACH ROW
	WHEN (
		OLD.id    != NEW.id    OR
		OLD.tweet != NEW.tweet OR
		(OLD.note_id IS DISTINCT FROM NEW.note_id AND NEW.note_id IS NOT NULL)
	)
	EXECUTE FUNCTION raise_exception('cannot change id or tweet, or note_id except to NULL');

CREATE TRIGGER tweets_forbid_truncate
	BEFORE TRUNCATE ON tweets
	EXECUTE FUNCTION raise_exception('truncate is forbidden');

-- Set the index to use for future CLUSTER operations
ALTER TABLE tweets CLUSTER ON tweets_pkey;
