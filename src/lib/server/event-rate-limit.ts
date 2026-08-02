import { getDb } from './db';

export const EVENT_REQUESTS_PER_HOUR = 120;

type EventBudgetDependencies = {
  consume?: (workspaceHash: string, limit: number) => Promise<boolean>;
};

export async function consumeEventRateLimit(
  workspaceHash: string,
  limit: number,
): Promise<boolean> {
  const sql = getDb();
  const windowStart = new Date();
  windowStart.setUTCMinutes(0, 0, 0);
  const rows = await sql`
    INSERT INTO rate_limits (
      workspace_hash,
      window_start,
      request_count
    )
    VALUES (${workspaceHash}, ${windowStart.toISOString()}, 1)
    ON CONFLICT (workspace_hash, window_start)
    DO UPDATE SET request_count = rate_limits.request_count + 1
    WHERE rate_limits.request_count < ${limit}
    RETURNING request_count
  `;
  return rows.length === 1;
}

export async function consumeWorkspaceEventBudget(
  workspaceHash: string,
  dependencies: EventBudgetDependencies = {},
): Promise<boolean> {
  const consume = dependencies.consume ?? consumeEventRateLimit;
  return consume(workspaceHash, EVENT_REQUESTS_PER_HOUR);
}

export function eventBudgetRetryAfter(now = new Date()): number {
  const nextWindow = new Date(now);
  nextWindow.setUTCHours(nextWindow.getUTCHours() + 1, 0, 0, 0);
  return Math.max(1, Math.ceil((nextWindow.getTime() - now.getTime()) / 1_000));
}
