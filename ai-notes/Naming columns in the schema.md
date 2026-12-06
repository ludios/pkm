Name a foreign-key column to `users` after the role that the referenced user plays in that row: `notes.owner_id`, `viewings.viewer_id`, or, say, `author_id`. Don't name it `user_id`. The project's owner asked for this on 2026-10-27. For foreign keys to `users`, this rule overrides pg-ddl's convention that "A foreign key names its target" (conventions.md).

The exception is `sessions.user_id`, which comes from cookied; cookied's queries depend on that name.
