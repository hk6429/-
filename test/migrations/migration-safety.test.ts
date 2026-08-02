import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

describe('database migration safety', () => {
  it('tracks a version and repairs existing tables idempotently', async () => {
    const schema = await readFile('db/schema.sql', 'utf8');

    expect(schema).toContain('schema_migrations');
    expect(schema).toMatch(
      /ALTER TABLE workspaces[\s\S]*?ADD COLUMN IF NOT EXISTS workspace_hash/i,
    );
    expect(schema).toMatch(
      /ALTER TABLE events[^;]*ADD COLUMN IF NOT EXISTS follow_up_at/i,
    );
    expect(schema).toMatch(
      /ALTER TABLE events[\s\S]*ALTER COLUMN follow_up_at TYPE date/i,
    );
    expect(schema).toMatch(
      /ADD COLUMN IF NOT EXISTS client_updated_at timestamptz/i,
    );
    expect(schema).toMatch(
      /ALTER TABLE source_rate_limits[^;]*ADD COLUMN IF NOT EXISTS source_hash/i,
    );
  });

  it('defines an idempotent atomic retention policy that preserves active events', async () => {
    const schema = await readFile('db/schema.sql', 'utf8');

    expect(schema).toMatch(
      /CREATE OR REPLACE FUNCTION public\.cleanup_anonymous_retention\(\s*retention_cutoff timestamptz\s*\)/i,
    );
    expect(schema).toMatch(
      /DELETE FROM public\.events\s+WHERE status = 'completed'\s+AND completed_at < retention_cutoff/i,
    );
    expect(schema).toMatch(
      /DELETE FROM public\.workspaces AS workspace\s+WHERE workspace\.created_at < retention_cutoff\s+AND NOT EXISTS \(\s*SELECT 1\s+FROM public\.events AS event\s+WHERE event\.workspace_hash = workspace\.workspace_hash\s*\)/i,
    );
    expect(schema.indexOf('DELETE FROM public.events')).toBeLessThan(
      schema.indexOf('DELETE FROM public.workspaces'),
    );
    expect(schema).toMatch(
      /CREATE INDEX IF NOT EXISTS events_completed_at_idx\s+ON events \(completed_at\)\s+WHERE status = 'completed'/i,
    );
    expect(schema).toMatch(
      /CREATE INDEX IF NOT EXISTS workspaces_created_at_idx\s+ON workspaces \(created_at\)/i,
    );
  });

  it('wraps changes in a transaction and verifies the complete catalog', async () => {
    const migration = await readFile('scripts/migrate.mjs', 'utf8');

    expect(migration).toContain('await pool.connect()');
    expect(migration).toMatch(/client\.query\(['"]BEGIN['"]\)/);
    expect(migration).toMatch(/client\.query\(['"]COMMIT['"]\)/);
    expect(migration).toMatch(/client\.query\(['"]ROLLBACK['"]\)/);
    expect(migration).toContain('await verify(client)');
    expect(migration).toContain('client.release()');
    expect(migration).toContain('information_schema.columns');
    expect(migration).toContain('pg_constraint');
    expect(migration).toContain('pg_indexes');
    expect(migration).toContain('schema v3');
    expect(migration).toContain("follow_up_at: ['date', 'YES']");
    expect(migration).toContain(
      "client_updated_at: ['timestamp with time zone', 'NO']",
    );
  });

  it('verifies retention function, indexes, and schema version three before commit', async () => {
    const migration = await readFile('scripts/migrate.mjs', 'utf8');

    expect(migration).toContain('const SCHEMA_VERSION = 3');
    expect(migration).toContain('events_completed_at_idx');
    expect(migration).toContain('workspaces_created_at_idx');
    expect(migration).toContain('pg_get_functiondef');
    expect(migration).toContain('cleanup_anonymous_retention');
    expect(migration).toContain('await verifyRetentionFunction(client)');
    expect(migration).toContain('schema v3');
  });

  it('runs DDL and catalog verification on one injected client', async () => {
    const moduleUrl = pathToFileURL(
      `${process.cwd()}/scripts/migrate.mjs`,
    ).href;
    const { runMigration } = await import(moduleUrl);
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (statement: string) => {
        queries.push(statement);
        return { rows: [] };
      }),
    };
    const verify = vi.fn(async () => undefined);

    await runMigration(client, 'SCHEMA DDL', verify);

    expect(verify).toHaveBeenCalledWith(client);
    expect(queries).toEqual([
      'BEGIN',
      'SCHEMA DDL',
      expect.stringContaining('INSERT INTO schema_migrations'),
      'COMMIT',
    ]);
  });

  it('rolls back on the same client when catalog verification fails', async () => {
    const moduleUrl = pathToFileURL(
      `${process.cwd()}/scripts/migrate.mjs`,
    ).href;
    const { runMigration } = await import(moduleUrl);
    const queries: string[] = [];
    const client = {
      query: vi.fn(async (statement: string) => {
        queries.push(statement);
        return { rows: [] };
      }),
    };
    const verify = vi.fn().mockRejectedValue(new Error('catalog mismatch'));

    await expect(
      runMigration(client, 'SCHEMA DDL', verify),
    ).rejects.toThrow('catalog mismatch');

    expect(verify).toHaveBeenCalledWith(client);
    expect(queries).toEqual([
      'BEGIN',
      'SCHEMA DDL',
      expect.stringContaining('INSERT INTO schema_migrations'),
      'ROLLBACK',
    ]);
    expect(queries).not.toContain('COMMIT');
  });
});
