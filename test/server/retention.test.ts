import { describe, expect, it, vi } from "vitest";

import {
  cleanupExpiredAnonymousData,
  runScheduledRetention,
  type RetentionSql,
} from "@/lib/server/retention";

describe("anonymous cloud retention", () => {
  it("uses the scheduled time to delete data older than thirty days and logs only aggregate counts", async () => {
    const scheduledTime = Date.parse("2026-07-29T02:00:00.000Z");
    const cleanup = vi.fn().mockResolvedValue({
      deletedEventCount: 4,
      deletedWorkspaceCount: 2,
    });
    const log = vi.fn();

    await expect(
      runScheduledRetention(scheduledTime, { cleanup, log }),
    ).resolves.toEqual({
      executedAt: "2026-07-29T02:00:00.000Z",
      deletedEventCount: 4,
      deletedWorkspaceCount: 2,
    });
    expect(cleanup).toHaveBeenCalledWith(
      new Date("2026-06-29T02:00:00.000Z"),
    );
    expect(log).toHaveBeenCalledWith({
      executedAt: "2026-07-29T02:00:00.000Z",
      deletedEventCount: 4,
      deletedWorkspaceCount: 2,
    });
    expect(Object.keys(log.mock.calls[0][0]).sort()).toEqual([
      "deletedEventCount",
      "deletedWorkspaceCount",
      "executedAt",
    ]);
  });

  it("runs the atomic database cleanup once and returns aggregate counts", async () => {
    const calls: Array<{ query: string; values: unknown[] }> = [];
    const sql: RetentionSql = async (strings, ...values) => {
      calls.push({
        query: strings.join("$parameter"),
        values,
      });
      return [
        {
          deleted_event_count: "3",
          deleted_workspace_count: "1",
        },
      ];
    };
    const cutoff = new Date("2026-06-29T02:00:00.000Z");

    await expect(
      cleanupExpiredAnonymousData(cutoff, sql),
    ).resolves.toEqual({
      deletedEventCount: 3,
      deletedWorkspaceCount: 1,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].query).toMatch(
      /cleanup_anonymous_retention\(\s*\$parameter::timestamptz\s*\)/,
    );
    expect(calls[0].values).toEqual([cutoff.toISOString()]);
  });

  it("fails closed instead of logging invalid database aggregate counts", async () => {
    const sql: RetentionSql = async () => [
      {
        deleted_event_count: "-1",
        deleted_workspace_count: "not-a-count",
      },
    ];

    await expect(
      cleanupExpiredAnonymousData(
        new Date("2026-06-29T02:00:00.000Z"),
        sql,
      ),
    ).rejects.toThrow("Invalid retention cleanup result");
  });
});
