Name a foreign-key column to `users` after the role that the user plays in that row (`notes.owner_id`, `viewings.viewer_id`, an author, …), not `user_id`. The name should say whose fact it is (see pg-ddl's "Whose fact is this?"). The user asked for this on 2026-10-27.

The exception is `sessions.user_id`, which comes from cookied; cookied's queries depend on that name.

`schema/` holds only `.sql` files; the TypeScript tests for the schema go in `tests/`.
