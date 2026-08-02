import { getDb } from "./db";

export const ANONYMOUS_RETENTION_DAYS = 30;

export type RetentionCounts = {
  deletedEventCount: number;
  deletedWorkspaceCount: number;
};

export type RetentionSummary = RetentionCounts & {
  executedAt: string;
};

type RetentionDependencies = {
  cleanup: (cutoff: Date) => Promise<RetentionCounts>;
  log: (summary: RetentionSummary) => void;
};

export type RetentionSql = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<Array<Record<string, unknown>>>;

export async function cleanupExpiredAnonymousData(
  cutoff: Date,
  sql: RetentionSql = getDb() as unknown as RetentionSql,
): Promise<RetentionCounts> {
  const rows = await sql`
    SELECT deleted_event_count, deleted_workspace_count
    FROM public.cleanup_anonymous_retention(
      ${cutoff.toISOString()}::timestamptz
    )
  `;
  const row = rows[0];
  const deletedEventCount = Number(row?.deleted_event_count);
  const deletedWorkspaceCount = Number(row?.deleted_workspace_count);
  if (
    !Number.isInteger(deletedEventCount) ||
    deletedEventCount < 0 ||
    !Number.isInteger(deletedWorkspaceCount) ||
    deletedWorkspaceCount < 0
  ) {
    throw new Error("Invalid retention cleanup result");
  }
  return {
    deletedEventCount,
    deletedWorkspaceCount,
  };
}

export async function runScheduledRetention(
  scheduledTime: number,
  dependencies: RetentionDependencies = {
    cleanup: cleanupExpiredAnonymousData,
    log: (summary) => console.info(JSON.stringify(summary)),
  },
): Promise<RetentionSummary> {
  const executedAt = new Date(scheduledTime);
  const cutoff = new Date(
    scheduledTime - ANONYMOUS_RETENTION_DAYS * 24 * 60 * 60 * 1_000,
  );
  const counts = await dependencies.cleanup(cutoff);
  const summary = {
    executedAt: executedAt.toISOString(),
    ...counts,
  };
  dependencies.log(summary);
  return summary;
}
