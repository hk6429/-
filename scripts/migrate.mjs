import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { Pool } from '@neondatabase/serverless';

const SCHEMA_VERSION = 3;
const TABLES = [
  'events',
  'rate_limits',
  'schema_migrations',
  'source_rate_limits',
  'workspaces',
];

const EXPECTED_COLUMNS = {
  events: {
    event_id: ['uuid', 'NO'],
    workspace_hash: ['text', 'NO'],
    category: ['text', 'NO'],
    status: ['text', 'NO'],
    follow_up_at: ['date', 'YES'],
    client_updated_at: ['timestamp with time zone', 'NO'],
    created_at: ['timestamp with time zone', 'NO'],
    updated_at: ['timestamp with time zone', 'NO'],
    completed_at: ['timestamp with time zone', 'YES'],
  },
  rate_limits: {
    workspace_hash: ['text', 'NO'],
    window_start: ['timestamp with time zone', 'NO'],
    request_count: ['integer', 'NO'],
  },
  schema_migrations: {
    version: ['integer', 'NO'],
    applied_at: ['timestamp with time zone', 'NO'],
  },
  source_rate_limits: {
    source_hash: ['text', 'NO'],
    scope: ['text', 'NO'],
    window_start: ['timestamp with time zone', 'NO'],
    request_count: ['integer', 'NO'],
  },
  workspaces: {
    workspace_hash: ['text', 'NO'],
    created_at: ['timestamp with time zone', 'NO'],
  },
};

const EXPECTED_PRIMARY_KEYS = {
  events: 'event_id',
  rate_limits: 'workspace_hash,window_start',
  schema_migrations: 'version',
  source_rate_limits: 'source_hash,scope,window_start',
  workspaces: 'workspace_hash',
};

function assertSchema(condition, label) {
  if (!condition) throw new Error(`Schema verification failed: ${label}`);
}

function normalized(value) {
  return value.replaceAll(/\s+/g, ' ').trim();
}

async function verifyTables(client) {
  const result = await client.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
  );
  const names = result.rows.map((row) => row.tablename);
  assertSchema(
    JSON.stringify(names) === JSON.stringify(TABLES),
    'public tables',
  );
}

async function verifyColumns(client) {
  const result = await client.query(
    `SELECT table_name, column_name, data_type, is_nullable
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = ANY($1)
      ORDER BY table_name, ordinal_position`,
    [TABLES],
  );
  const actual = Object.fromEntries(TABLES.map((table) => [table, {}]));
  for (const row of result.rows) {
    actual[row.table_name][row.column_name] = [
      row.data_type,
      row.is_nullable,
    ];
  }
  for (const table of TABLES) {
    const sorted = (value) =>
      Object.fromEntries(Object.entries(value).sort(([left], [right]) =>
        left.localeCompare(right),
      ));
    assertSchema(
      JSON.stringify(sorted(actual[table])) ===
        JSON.stringify(sorted(EXPECTED_COLUMNS[table])),
      `columns, types, and nullability for ${table}`,
    );
  }
}

async function verifyPrimaryKeys(client) {
  const result = await client.query(
    `SELECT relation.relname AS table_name,
            array_to_string(
              array_agg(attribute.attname ORDER BY key_column.position),
              ','
            ) AS columns
       FROM pg_constraint AS constraint_record
       JOIN pg_class AS relation
         ON relation.oid = constraint_record.conrelid
       JOIN pg_namespace AS namespace
         ON namespace.oid = relation.relnamespace
       CROSS JOIN LATERAL
         unnest(constraint_record.conkey) WITH ORDINALITY
         AS key_column(attribute_number, position)
       JOIN pg_attribute AS attribute
         ON attribute.attrelid = constraint_record.conrelid
        AND attribute.attnum = key_column.attribute_number
      WHERE namespace.nspname = 'public'
        AND constraint_record.contype = 'p'
        AND relation.relname = ANY($1)
      GROUP BY relation.relname
      ORDER BY relation.relname`,
    [TABLES],
  );
  const actual = Object.fromEntries(
    result.rows.map((row) => [row.table_name, row.columns]),
  );
  assertSchema(
    JSON.stringify(actual) === JSON.stringify(EXPECTED_PRIMARY_KEYS),
    'primary keys',
  );
}

async function verifyForeignKeys(client) {
  const result = await client.query(
    `SELECT relation.relname AS table_name,
            constraint_record.conname AS constraint_name,
            pg_get_constraintdef(constraint_record.oid) AS definition
       FROM pg_constraint AS constraint_record
       JOIN pg_class AS relation
         ON relation.oid = constraint_record.conrelid
       JOIN pg_namespace AS namespace
         ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND constraint_record.contype = 'f'
        AND relation.relname = ANY($1)
      ORDER BY relation.relname, constraint_record.conname`,
    [TABLES],
  );
  const expected = [
    ['events', 'events_workspace_hash_fkey'],
    ['rate_limits', 'rate_limits_workspace_hash_fkey'],
  ];
  const actual = result.rows.map((row) => [
    row.table_name,
    row.constraint_name,
  ]);
  assertSchema(
    JSON.stringify(actual) === JSON.stringify(expected),
    'foreign keys',
  );
  for (const row of result.rows) {
    assertSchema(
      normalized(row.definition) ===
        'FOREIGN KEY (workspace_hash) REFERENCES workspaces(workspace_hash) ON DELETE CASCADE',
      `foreign key ${row.constraint_name}`,
    );
  }
}

async function verifyChecks(client) {
  const result = await client.query(
    `SELECT constraint_record.conname AS constraint_name,
            pg_get_constraintdef(constraint_record.oid) AS definition
       FROM pg_constraint AS constraint_record
       JOIN pg_class AS relation
         ON relation.oid = constraint_record.conrelid
       JOIN pg_namespace AS namespace
         ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND relation.relname = 'events'
        AND constraint_record.contype = 'c'
      ORDER BY constraint_record.conname`,
  );
  const expectedValues = {
    events_category_check: [
      'attendance',
      'behavior',
      'learning',
      'other',
      'peer',
    ],
    events_status_check: [
      'completed',
      'contact_again',
      'contacted',
      'observing',
      'ready',
      'referred',
    ],
  };
  assertSchema(
    JSON.stringify(result.rows.map((row) => row.constraint_name)) ===
      JSON.stringify(Object.keys(expectedValues)),
    'check constraints',
  );
  for (const row of result.rows) {
    const values = [...row.definition.matchAll(/'([^']+)'/g)]
      .map((match) => match[1])
      .sort();
    assertSchema(
      JSON.stringify(values) ===
        JSON.stringify(expectedValues[row.constraint_name]),
      `check constraint ${row.constraint_name}`,
    );
  }
}

async function verifyIndexes(client) {
  const result = await client.query(
    `SELECT indexname, indexdef
       FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname = ANY($1)
      ORDER BY indexname`,
    [[
      'events_completed_at_idx',
      'events_workspace_follow_up_idx',
      'workspaces_created_at_idx',
    ]],
  );
  const indexes = Object.fromEntries(
    result.rows.map((row) => [row.indexname, normalized(row.indexdef)]),
  );
  assertSchema(
    JSON.stringify(Object.keys(indexes)) ===
      JSON.stringify([
        'events_completed_at_idx',
        'events_workspace_follow_up_idx',
        'workspaces_created_at_idx',
      ]),
    'retention and follow-up indexes',
  );
  assertSchema(
    /\(workspace_hash, follow_up_at\)$/.test(
      indexes.events_workspace_follow_up_idx,
    ),
    'follow-up index columns',
  );
  assertSchema(
    indexes.events_completed_at_idx.includes('(completed_at)') &&
      indexes.events_completed_at_idx.includes("status = 'completed'"),
    'completed retention index',
  );
  assertSchema(
    /\(created_at\)$/.test(indexes.workspaces_created_at_idx),
    'workspace retention index',
  );
}

async function verifyRetentionFunction(client) {
  const result = await client.query(
    `SELECT pg_get_functiondef(procedure_record.oid) AS definition
       FROM pg_proc AS procedure_record
       JOIN pg_namespace AS namespace
         ON namespace.oid = procedure_record.pronamespace
      WHERE namespace.nspname = 'public'
        AND procedure_record.proname = 'cleanup_anonymous_retention'`,
  );
  assertSchema(result.rows.length === 1, 'retention function');
  const definition = normalized(result.rows[0].definition);
  const deleteEventsAt = definition.indexOf('DELETE FROM public.events');
  const deleteWorkspacesAt = definition.indexOf(
    'DELETE FROM public.workspaces',
  );
  assertSchema(
    deleteEventsAt >= 0 &&
      definition.includes("status = 'completed'") &&
      definition.includes('completed_at < retention_cutoff'),
    'completed event retention predicate',
  );
  assertSchema(
    deleteWorkspacesAt > deleteEventsAt &&
      definition.includes('workspace.created_at < retention_cutoff') &&
      definition.includes(
        'event.workspace_hash = workspace.workspace_hash',
      ),
    'empty workspace retention predicate and order',
  );
}

async function verifyVersion(client) {
  const result = await client.query(
    'SELECT version FROM schema_migrations ORDER BY version',
  );
  assertSchema(
    JSON.stringify(result.rows.map((row) => row.version)) ===
      JSON.stringify([1, 2, SCHEMA_VERSION]),
    'schema version',
  );
}

async function verifySchema(client) {
  await verifyTables(client);
  await verifyColumns(client);
  await verifyPrimaryKeys(client);
  await verifyForeignKeys(client);
  await verifyChecks(client);
  await verifyIndexes(client);
  await verifyRetentionFunction(client);
  await verifyVersion(client);
}

export async function runMigration(
  client,
  schema,
  verify = verifySchema,
) {
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(schema);
    await client.query(
      `INSERT INTO schema_migrations (version)
       SELECT generate_series(1, $1)
       ON CONFLICT (version) DO NOTHING`,
      [SCHEMA_VERSION],
    );
    await verify(client);
    await client.query('COMMIT');
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL 未設定');

  const schema = await readFile(
    new URL('../db/schema.sql', import.meta.url),
    'utf8',
  );
  const pool = new Pool({ connectionString });
  const client = await pool.connect();

  try {
    await runMigration(client, schema);
    console.log(
      'Migration verified: schema v3; retention function; events, rate_limits, schema_migrations, source_rate_limits, workspaces',
    );
  } finally {
    client.release();
    await pool.end();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
