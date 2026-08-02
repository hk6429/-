import { openDB } from 'idb';
import { describe, expect, it, vi } from 'vitest';
import { SyncQueue } from '@/lib/storage/sync-queue';

const eventId = '018f47a8-7b2c-7e64-8f5f-1bb77c4d8f31';
const updatedAt = '2026-08-01T00:00:00.000Z';

function queue() {
  return new SyncQueue(`sync-${crypto.randomUUID()}`);
}

function post(id = crypto.randomUUID()) {
  return {
    id,
    method: 'POST' as const,
    path: '/api/events' as const,
    body: {
      eventId,
      category: 'learning' as const,
      status: 'contacted' as const,
      followUpAt: '2026-08-15',
      clientUpdatedAt: updatedAt,
    },
  };
}

describe('anonymous sync queue', () => {
  it('rejects PII and malformed method/path/body combinations before storage', async () => {
    const target = queue();
    await expect(
      target.enqueue({
        ...post(),
        body: { ...post().body, facts: '王小明未交作業' },
      } as never),
    ).rejects.toThrow();
    await expect(
      target.enqueue({
        id: crypto.randomUUID(),
        method: 'DELETE',
        path: `/api/events/${eventId}`,
        body: {},
      } as never),
    ).rejects.toThrow();
    expect(await target.size()).toBe(0);
  });

  it('retains retryable failures, honors Retry-After, then removes success', async () => {
    const target = queue();
    await target.enqueue(post());
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 429,
          headers: { 'retry-after': '30' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await target.flush(fetcher, 1_000, () => 'workspace-secret');
    await target.flush(fetcher, 20_000, () => 'workspace-secret');
    expect(fetcher).toHaveBeenCalledTimes(1);
    await target.flush(fetcher, 31_001, () => 'workspace-secret');
    expect(await target.size()).toBe(0);
  });

  it('sends the token only as a header and DELETE without a body', async () => {
    const target = queue();
    await target.enqueue({
      id: crypto.randomUUID(),
      method: 'DELETE',
      path: `/api/events/${eventId}`,
    });
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));

    await target.flush(fetcher, 1_000, () => 'workspace-secret');

    expect(fetcher).toHaveBeenCalledWith(
      `/api/events/${eventId}`,
      expect.objectContaining({
        method: 'DELETE',
        headers: expect.objectContaining({
          'x-workspace-token': 'workspace-secret',
        }),
        body: undefined,
      }),
    );
    expect(JSON.stringify(fetcher.mock.calls)).not.toContain('"body":{}');
  });

  it('treats DELETE 404 as an idempotent success after a response was lost', async () => {
    const target = queue();
    await target.enqueue({
      id: crypto.randomUUID(),
      method: 'DELETE',
      path: `/api/events/${eventId}`,
    });

    await target.flush(
      vi.fn().mockResolvedValue(new Response(null, { status: 404 })),
      1_000,
      () => 'workspace-secret',
    );

    expect(await target.size()).toBe(0);
    expect(await target.deadLetterCount()).toBe(0);
  });

  it('moves permanent 4xx failures to a safe dead letter', async () => {
    const target = queue();
    await target.enqueue(post());
    await target.flush(
      async () => new Response(null, { status: 422 }),
      1_000,
      () => 'workspace-secret',
    );

    expect(await target.size()).toBe(0);
    expect(await target.deadLetterCount()).toBe(1);
    expect(await target.listDeadLetters()).toEqual([
      expect.objectContaining({ reason: 'HTTP_422' }),
    ]);
    expect(JSON.stringify(await target.listDeadLetters())).not.toContain(
      '王小明',
    );
  });

  it('uses one atomic lease across concurrent flush calls', async () => {
    const target = queue();
    await target.enqueue(post());
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetcher = vi.fn(async () => {
      await blocked;
      return new Response(null, { status: 204 });
    });

    const first = target.flush(fetcher, 1_000, () => 'workspace-secret');
    const second = target.flush(fetcher, 1_000, () => 'workspace-secret');
    await Promise.resolve();
    release();
    await Promise.all([first, second]);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await target.size()).toBe(0);
  });

  it('stops before the next claimed change when the session predicate expires', async () => {
    const target = queue();
    await target.enqueue(post());
    await target.enqueue(post());
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    let active = true;
    const fetcher = vi.fn(async () => {
      await blocked;
      return new Response(null, { status: 204 });
    });

    const flushing = target.flush(
      fetcher,
      1_000,
      () => 'workspace-secret',
      { isSessionActive: () => active },
    );
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    active = false;
    release();
    await flushing;

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await target.size()).toBe(1);
  });

  it('releases the current and remaining claims when an abort interrupts a pending fetch', async () => {
    const target = queue();
    await target.enqueue(post());
    await target.enqueue(post());
    const controller = new AbortController();
    const fetcher = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
    );

    const flushing = target.flush(
      fetcher,
      1_000,
      () => 'workspace-secret',
      { signal: controller.signal },
    );
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    controller.abort();
    await flushing;

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await target.size()).toBe(2);
  });

  it('deletes invalid legacy records without preserving their body', async () => {
    const name = `sync-${crypto.randomUUID()}`;
    const target = new SyncQueue(name);
    await target.size();
    const database = await openDB(name, 2);
    await database.put('sync', {
      id: 'legacy-pii',
      method: 'POST',
      path: '/api/events',
      body: { facts: '王小明未交作業' },
      attempts: 0,
      nextAttemptAt: 0,
    });
    database.close();

    await target.flush(
      vi.fn(),
      1_000,
      () => 'workspace-secret',
    );

    expect(await target.size()).toBe(0);
    expect(await target.listDeadLetters()).toEqual([
      expect.objectContaining({ reason: 'INVALID_RECORD' }),
    ]);
    expect(JSON.stringify(await target.listDeadLetters())).not.toContain(
      'legacy-pii',
    );
  });

  it('destroys pending and dead-letter records so reopening starts empty', async () => {
    const name = `sync-destroy-${crypto.randomUUID()}`;
    const target = new SyncQueue(name);
    const observer = new SyncQueue(name);
    await target.enqueue(post());
    await observer.size();
    const database = await openDB(name, 2);
    await database.put('dead-letter', {
      id: crypto.randomUUID(),
      reason: 'HTTP_422',
    });
    database.close();

    await target.destroy();

    const reopened = new SyncQueue(name);
    expect(await reopened.size()).toBe(0);
    expect(await reopened.deadLetterCount()).toBe(0);
  });

  it('does not resurrect a superseded leased change after a failed response', async () => {
    const target = queue();
    const firstId = crypto.randomUUID();
    await target.enqueue({
      id: firstId,
      method: 'PATCH',
      path: `/api/events/${eventId}`,
      body: {
        status: 'observing',
        followUpAt: '2026-08-15',
        clientUpdatedAt: '2026-08-02T00:00:00.000Z',
      },
    });
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const flushing = target.flush(
      async () => {
        await blocked;
        return new Response(null, { status: 503 });
      },
      1_000,
      () => 'workspace-secret',
    );
    await vi.waitFor(() => expect(target.size()).resolves.toBe(1));
    const latestId = crypto.randomUUID();
    await target.enqueue({
      id: latestId,
      method: 'PATCH',
      path: `/api/events/${eventId}`,
      body: {
        status: 'completed',
        followUpAt: null,
        clientUpdatedAt: '2026-08-03T00:00:00.000Z',
      },
    });
    release();
    await flushing;

    expect(await target.size()).toBe(1);
  });
});
