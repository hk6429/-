CREATE TABLE IF NOT EXISTS schema_migrations ();
ALTER TABLE schema_migrations
  ADD COLUMN IF NOT EXISTS version integer,
  ADD COLUMN IF NOT EXISTS applied_at timestamptz;
ALTER TABLE schema_migrations
  ALTER COLUMN applied_at SET DEFAULT now();
UPDATE schema_migrations SET applied_at = now() WHERE applied_at IS NULL;
ALTER TABLE schema_migrations
  ALTER COLUMN version SET NOT NULL,
  ALTER COLUMN applied_at SET NOT NULL;

CREATE TABLE IF NOT EXISTS workspaces ();
ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS workspace_hash text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz;
ALTER TABLE workspaces
  ALTER COLUMN created_at SET DEFAULT now();
UPDATE workspaces SET created_at = now() WHERE created_at IS NULL;
ALTER TABLE workspaces
  ALTER COLUMN workspace_hash SET NOT NULL,
  ALTER COLUMN created_at SET NOT NULL;

CREATE TABLE IF NOT EXISTS events ();
ALTER TABLE events
  ADD COLUMN IF NOT EXISTS event_id uuid,
  ADD COLUMN IF NOT EXISTS workspace_hash text,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS status text,
  ADD COLUMN IF NOT EXISTS follow_up_at date,
  ADD COLUMN IF NOT EXISTS client_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz;
ALTER TABLE events
  ALTER COLUMN follow_up_at TYPE date USING follow_up_at::date,
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN updated_at SET DEFAULT now();
UPDATE events SET created_at = now() WHERE created_at IS NULL;
UPDATE events SET updated_at = now() WHERE updated_at IS NULL;
UPDATE events SET client_updated_at = updated_at WHERE client_updated_at IS NULL;
UPDATE events
  SET completed_at = updated_at
  WHERE status = 'completed' AND completed_at IS NULL;
ALTER TABLE events
  ALTER COLUMN event_id SET NOT NULL,
  ALTER COLUMN workspace_hash SET NOT NULL,
  ALTER COLUMN category SET NOT NULL,
  ALTER COLUMN status SET NOT NULL,
  ALTER COLUMN client_updated_at SET NOT NULL,
  ALTER COLUMN created_at SET NOT NULL,
  ALTER COLUMN updated_at SET NOT NULL;

CREATE TABLE IF NOT EXISTS rate_limits ();
ALTER TABLE rate_limits
  ADD COLUMN IF NOT EXISTS workspace_hash text,
  ADD COLUMN IF NOT EXISTS window_start timestamptz,
  ADD COLUMN IF NOT EXISTS request_count integer;
ALTER TABLE rate_limits
  ALTER COLUMN workspace_hash SET NOT NULL,
  ALTER COLUMN window_start SET NOT NULL,
  ALTER COLUMN request_count SET NOT NULL;

CREATE TABLE IF NOT EXISTS source_rate_limits ();
ALTER TABLE source_rate_limits
  ADD COLUMN IF NOT EXISTS source_hash text,
  ADD COLUMN IF NOT EXISTS scope text,
  ADD COLUMN IF NOT EXISTS window_start timestamptz,
  ADD COLUMN IF NOT EXISTS request_count integer;
ALTER TABLE source_rate_limits
  ALTER COLUMN source_hash SET NOT NULL,
  ALTER COLUMN scope SET NOT NULL,
  ALTER COLUMN window_start SET NOT NULL,
  ALTER COLUMN request_count SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'schema_migrations'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE schema_migrations
      ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'workspaces'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE workspaces
      ADD CONSTRAINT workspaces_pkey PRIMARY KEY (workspace_hash);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'events'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE events
      ADD CONSTRAINT events_pkey PRIMARY KEY (event_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'rate_limits'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE rate_limits
      ADD CONSTRAINT rate_limits_pkey
      PRIMARY KEY (workspace_hash, window_start);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'source_rate_limits'::regclass AND contype = 'p'
  ) THEN
    ALTER TABLE source_rate_limits
      ADD CONSTRAINT source_rate_limits_pkey
      PRIMARY KEY (source_hash, scope, window_start);
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'events'::regclass
      AND conname = 'events_workspace_hash_fkey'
  ) THEN
    ALTER TABLE events
      ADD CONSTRAINT events_workspace_hash_fkey
      FOREIGN KEY (workspace_hash)
      REFERENCES workspaces(workspace_hash)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'rate_limits'::regclass
      AND conname = 'rate_limits_workspace_hash_fkey'
  ) THEN
    ALTER TABLE rate_limits
      ADD CONSTRAINT rate_limits_workspace_hash_fkey
      FOREIGN KEY (workspace_hash)
      REFERENCES workspaces(workspace_hash)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'events'::regclass
      AND conname = 'events_category_check'
  ) THEN
    ALTER TABLE events
      ADD CONSTRAINT events_category_check
      CHECK (category IN ('learning', 'behavior', 'attendance', 'peer', 'other'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'events'::regclass
      AND conname = 'events_status_check'
  ) THEN
    ALTER TABLE events
      ADD CONSTRAINT events_status_check
      CHECK (
        status IN (
          'ready',
          'contacted',
          'observing',
          'contact_again',
          'referred',
          'completed'
        )
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS events_workspace_follow_up_idx
  ON events (workspace_hash, follow_up_at);

CREATE INDEX IF NOT EXISTS events_completed_at_idx
  ON events (completed_at)
  WHERE status = 'completed';

CREATE INDEX IF NOT EXISTS workspaces_created_at_idx
  ON workspaces (created_at);

CREATE OR REPLACE FUNCTION public.cleanup_anonymous_retention(
  retention_cutoff timestamptz
)
RETURNS TABLE (
  deleted_event_count bigint,
  deleted_workspace_count bigint
)
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $retention$
DECLARE
  event_count bigint;
  workspace_count bigint;
BEGIN
  DELETE FROM public.events
  WHERE status = 'completed'
    AND completed_at < retention_cutoff;
  GET DIAGNOSTICS event_count = ROW_COUNT;

  DELETE FROM public.workspaces AS workspace
  WHERE workspace.created_at < retention_cutoff
    AND NOT EXISTS (
      SELECT 1
      FROM public.events AS event
      WHERE event.workspace_hash = workspace.workspace_hash
    );
  GET DIAGNOSTICS workspace_count = ROW_COUNT;

  RETURN QUERY SELECT event_count, workspace_count;
END
$retention$;
