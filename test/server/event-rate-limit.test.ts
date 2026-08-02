import { describe, expect, it, vi } from 'vitest';
import {
  consumeWorkspaceEventBudget,
  EVENT_REQUESTS_PER_HOUR,
  eventBudgetRetryAfter,
} from '@/lib/server/event-rate-limit';

describe('authenticated event rate limiting', () => {
  it('keeps each anonymous workspace in its own hourly budget', async () => {
    const consume = vi.fn().mockResolvedValue(true);

    await expect(
      consumeWorkspaceEventBudget('workspace-a', { consume }),
    ).resolves.toBe(true);
    await expect(
      consumeWorkspaceEventBudget('workspace-b', { consume }),
    ).resolves.toBe(true);

    expect(consume.mock.calls).toEqual([
      ['workspace-a', EVENT_REQUESTS_PER_HOUR],
      ['workspace-b', EVENT_REQUESTS_PER_HOUR],
    ]);
  });

  it('returns the remaining seconds in the current UTC hour', () => {
    expect(eventBudgetRetryAfter(new Date('2026-08-01T12:00:00.000Z'))).toBe(
      3600,
    );
    expect(eventBudgetRetryAfter(new Date('2026-08-01T12:59:59.001Z'))).toBe(
      1,
    );
  });
});
