-- Model-output: Claude Opus 5.5

-- These extensions are intentionally installed to `public.` instead of `pkm.`.
SET search_path TO public;

CREATE EXTENSION IF NOT EXISTS periods CASCADE;

-- For gen_random_bytes in sessions.sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- For notes_body_trgm_index, by which searches find notes
CREATE EXTENSION IF NOT EXISTS pg_trgm;
