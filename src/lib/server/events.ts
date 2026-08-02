import { getDb } from './db';

export type CloudStatus =
  | 'contacted'
  | 'observing'
  | 'contact_again'
  | 'referred'
  | 'completed';
export type CloudEventInput = {
  eventId: string;
  category: 'learning' | 'behavior' | 'attendance' | 'peer' | 'other';
  status: 'contacted';
  followUpAt: string | null;
  clientUpdatedAt: string;
};
export type CloudEventUpdate = {
  status: CloudStatus;
  followUpAt: string | null;
  clientUpdatedAt: string;
};
export type EventMutationResult =
  | { kind: 'ok'; event: unknown }
  | { kind: 'not_found' }
  | { kind: 'conflict' };

export async function listEvents(workspaceHash: string) {
  const sql = getDb();
  return sql`
    SELECT event_id, category, status, follow_up_at, client_updated_at, created_at, updated_at, completed_at
    FROM events
    WHERE workspace_hash = ${workspaceHash}
    ORDER BY follow_up_at NULLS LAST, created_at
  `;
}

export async function createEvent(
  workspaceHash: string,
  input: CloudEventInput,
): Promise<EventMutationResult> {
  const sql = getDb();
  const rows = await sql`
    INSERT INTO events (
      event_id, workspace_hash, category, status, follow_up_at, client_updated_at
    )
    VALUES (
      ${input.eventId}, ${workspaceHash}, ${input.category}, ${input.status},
      ${input.followUpAt}, ${input.clientUpdatedAt}
    )
    ON CONFLICT (event_id) DO UPDATE
      SET follow_up_at = EXCLUDED.follow_up_at,
          client_updated_at = EXCLUDED.client_updated_at,
          updated_at = now()
    WHERE events.workspace_hash = EXCLUDED.workspace_hash
      AND events.category = EXCLUDED.category
      AND events.status = EXCLUDED.status
      AND (
        events.client_updated_at < EXCLUDED.client_updated_at
        OR (
          events.client_updated_at = EXCLUDED.client_updated_at
          AND events.follow_up_at IS NOT DISTINCT FROM EXCLUDED.follow_up_at
        )
      )
    RETURNING event_id, category, status, follow_up_at, client_updated_at, created_at, updated_at, completed_at
  `;
  return rows[0]
    ? { kind: 'ok', event: rows[0] }
    : { kind: 'conflict' };
}

export async function updateEvent(
  workspaceHash: string,
  eventId: string,
  input: CloudEventUpdate,
): Promise<EventMutationResult> {
  const sql = getDb();
  const rows = await sql`
    WITH existing AS MATERIALIZED (
      SELECT event_id
      FROM events
      WHERE event_id = ${eventId} AND workspace_hash = ${workspaceHash}
    ),
    updated AS (
      UPDATE events
      SET status = ${input.status},
          follow_up_at = ${input.followUpAt},
          client_updated_at = ${input.clientUpdatedAt},
          updated_at = now(),
          completed_at = CASE
            WHEN ${input.status} = 'completed'
              THEN COALESCE(events.completed_at, now())
            ELSE NULL
          END
      WHERE events.event_id = ${eventId}
        AND events.workspace_hash = ${workspaceHash}
        AND (
          (
            events.client_updated_at < ${input.clientUpdatedAt}
            AND (
              events.status = ${input.status}
              OR (events.status = 'contacted' AND ${input.status} IN ('observing', 'contact_again', 'completed'))
              OR (events.status = 'observing' AND ${input.status} IN ('contact_again', 'referred', 'completed'))
              OR (events.status = 'contact_again' AND ${input.status} IN ('contacted', 'referred', 'completed'))
              OR (events.status = 'referred' AND ${input.status} IN ('observing', 'completed'))
              OR (events.status = 'completed' AND ${input.status} = 'observing')
            )
          )
          OR (
            events.client_updated_at = ${input.clientUpdatedAt}
            AND events.status = ${input.status}
            AND events.follow_up_at IS NOT DISTINCT FROM ${input.followUpAt}::date
          )
        )
      RETURNING event_id, category, status, follow_up_at, client_updated_at, created_at, updated_at, completed_at
    )
    SELECT
      CASE
        WHEN EXISTS (SELECT 1 FROM updated) THEN 'ok'
        WHEN EXISTS (SELECT 1 FROM existing) THEN 'conflict'
        ELSE 'not_found'
      END AS kind,
      (SELECT row_to_json(updated) FROM updated) AS event
  `;
  const result = rows[0] as { kind: EventMutationResult['kind']; event: unknown };
  return result.kind === 'ok'
    ? { kind: 'ok', event: result.event }
    : { kind: result.kind };
}

export async function deleteEvent(
  workspaceHash: string,
  eventId: string,
): Promise<boolean> {
  const sql = getDb();
  const rows = await sql`
    DELETE FROM events
    WHERE event_id = ${eventId} AND workspace_hash = ${workspaceHash}
    RETURNING event_id
  `;
  return rows.length === 1;
}
