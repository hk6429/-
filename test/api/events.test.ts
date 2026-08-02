import { describe, expect, it, vi } from 'vitest';
import {
  handleCreateEvent,
  handleListEvents,
  validateCloudEventInput,
} from '@/app/api/events/route';
import {
  handleDeleteEvent,
  handleUpdateEvent,
} from '@/app/api/events/[eventId]/route';

const eventId = '018f47a8-7b2c-7e64-8f5f-1bb77c4d8f31';

describe('anonymous event API', () => {
  it('accepts only metadata fields', () => {
    expect(() =>
      validateCloudEventInput({
        eventId: crypto.randomUUID(),
        category: 'learning',
        status: 'contacted',
        followUpAt: '2026-08-01',
        clientUpdatedAt: '2026-08-01T00:00:00.000Z',
      }),
    ).not.toThrow();
  });

  it('rejects sensitive free text', () => {
    expect(() =>
      validateCloudEventInput({
        eventId: crypto.randomUUID(),
        category: 'learning',
        status: 'contacted',
        followUpAt: null,
        clientUpdatedAt: '2026-08-01T00:00:00.000Z',
        facts: '王小明未交作業',
      }),
    ).toThrow();
  });

  it('rejects timestamps and non-contacted initial states', () => {
    const base = {
      eventId: crypto.randomUUID(),
      category: 'learning',
      status: 'contacted',
      followUpAt: '2026-08-01',
      clientUpdatedAt: '2026-08-01T00:00:00.000Z',
    };

    expect(() =>
      validateCloudEventInput({
        ...base,
        followUpAt: '2026-08-01T00:00:00.000Z',
      }),
    ).toThrow();
    expect(() =>
      validateCloudEventInput({ ...base, status: 'observing' }),
    ).toThrow();
  });

  it('separates auth, validation, conflict, and database failures', async () => {
    const valid = {
      eventId: crypto.randomUUID(),
      category: 'learning',
      status: 'contacted',
      followUpAt: '2026-08-01',
      clientUpdatedAt: '2026-08-01T00:00:00.000Z',
    } as const;
    const noToken = new Request('https://example.test/api/events', {
      method: 'POST',
      body: JSON.stringify(valid),
    });
    const noTokenBudget = vi.fn();
    expect(
      (
        await handleCreateEvent(noToken, {
          consumeBudget: noTokenBudget,
          create: vi.fn(),
        })
      ).status,
    ).toBe(401);
    expect(noTokenBudget).not.toHaveBeenCalled();

    const request = (body: unknown) =>
      new Request('https://example.test/api/events', {
        method: 'POST',
        headers: { 'x-workspace-token': 'x'.repeat(32) },
        body: JSON.stringify(body),
      });
    expect(
      (await handleCreateEvent(request({ ...valid, facts: 'PII' }), {
        consumeBudget: vi.fn().mockResolvedValue(true),
        create: vi.fn(),
      })).status,
    ).toBe(422);
    expect(
      (await handleCreateEvent(request(valid), {
        consumeBudget: vi.fn().mockResolvedValue(true),
        create: vi.fn().mockResolvedValue({ kind: 'conflict' }),
      })).status,
    ).toBe(409);
    expect(
      (await handleCreateEvent(request(valid), {
        consumeBudget: vi.fn().mockResolvedValue(true),
        create: vi.fn().mockRejectedValue(new Error('db unavailable')),
      })).status,
    ).toBe(503);
  });

  it('returns 503 for an authenticated list database failure', async () => {
    const request = new Request('https://example.test/api/events', {
      headers: { 'x-workspace-token': 'x'.repeat(32) },
    });
    const response = await handleListEvents(request, {
      consumeBudget: vi.fn().mockResolvedValue(true),
      list: vi.fn().mockRejectedValue(new Error('db unavailable')),
    });
    expect(response.status).toBe(503);
  });

  it('rate limits authenticated event lists before reading cloud data', async () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-08-01T12:30:00.000Z');
    const list = vi.fn();
    const response = await handleListEvents(
      new Request('https://example.test/api/events', {
        headers: { 'x-workspace-token': 'x'.repeat(32) },
      }),
      {
        consumeBudget: vi.fn().mockResolvedValue(false),
        list,
      },
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('1800');
    expect(await response.json()).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: '同步操作次數已達本小時上限',
      },
    });
    expect(list).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('rate limits authenticated event creation before writing cloud data', async () => {
    const create = vi.fn();
    const response = await handleCreateEvent(
      new Request('https://example.test/api/events', {
        method: 'POST',
        headers: { 'x-workspace-token': 'x'.repeat(32) },
        body: JSON.stringify({
          eventId,
          category: 'learning',
          status: 'contacted',
          followUpAt: null,
          clientUpdatedAt: '2026-08-01T00:00:00.000Z',
        }),
      }),
      {
        consumeBudget: vi.fn().mockResolvedValue(false),
        create,
      },
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toMatch(/^\d+$/);
    expect(create).not.toHaveBeenCalled();
  });

  it('rate limits authenticated event updates before writing cloud data', async () => {
    const update = vi.fn();
    const response = await handleUpdateEvent(
      new Request(`https://example.test/api/events/${eventId}`, {
        method: 'PATCH',
        headers: { 'x-workspace-token': 'x'.repeat(32) },
        body: JSON.stringify({
          status: 'observing',
          followUpAt: null,
          clientUpdatedAt: '2026-08-02T00:00:00.000Z',
        }),
      }),
      { params: Promise.resolve({ eventId }) },
      {
        consumeBudget: vi.fn().mockResolvedValue(false),
        update,
      },
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toMatch(/^\d+$/);
    expect(update).not.toHaveBeenCalled();
  });

  it('rate limits authenticated event deletion before writing cloud data', async () => {
    const deletion = vi.fn();
    const response = await handleDeleteEvent(
      new Request(`https://example.test/api/events/${eventId}`, {
        method: 'DELETE',
        headers: { 'x-workspace-token': 'x'.repeat(32) },
      }),
      { params: Promise.resolve({ eventId }) },
      {
        consumeBudget: vi.fn().mockResolvedValue(false),
        delete: deletion,
      },
    );

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toMatch(/^\d+$/);
    expect(deletion).not.toHaveBeenCalled();
  });

  it('separates invalid paths, missing events, conflicts, and delete auth', async () => {
    const token = { 'x-workspace-token': 'x'.repeat(32) };
    const updateBody = {
      status: 'observing',
      followUpAt: '2026-08-15',
      clientUpdatedAt: '2026-08-02T00:00:00.000Z',
    };
    const patch = new Request('https://example.test/api/events/bad', {
      method: 'PATCH',
      headers: token,
      body: JSON.stringify(updateBody),
    });
    expect(
      (
        await handleUpdateEvent(
          patch,
          { params: Promise.resolve({ eventId: 'bad' }) },
          {
            consumeBudget: vi.fn().mockResolvedValue(true),
            update: vi.fn(),
          },
        )
      ).status,
    ).toBe(422);

    for (const [kind, status] of [
      ['not_found', 404],
      ['conflict', 409],
    ] as const) {
      const response = await handleUpdateEvent(
        new Request(`https://example.test/api/events/${eventId}`, {
          method: 'PATCH',
          headers: token,
          body: JSON.stringify(updateBody),
        }),
        { params: Promise.resolve({ eventId }) },
        {
          consumeBudget: vi.fn().mockResolvedValue(true),
          update: vi.fn().mockResolvedValue({ kind }),
        },
      );
      expect(response.status).toBe(status);
    }

    const unauthorizedDeleteBudget = vi.fn();
    const unauthorizedDelete = await handleDeleteEvent(
      new Request(`https://example.test/api/events/${eventId}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ eventId }) },
      {
        consumeBudget: unauthorizedDeleteBudget,
        delete: vi.fn(),
      },
    );
    expect(unauthorizedDelete.status).toBe(401);
    expect(unauthorizedDeleteBudget).not.toHaveBeenCalled();
  });

  it('makes authenticated delete idempotent without revealing event existence', async () => {
    const deletion = vi.fn().mockResolvedValue(false);
    const response = await handleDeleteEvent(
      new Request(`https://example.test/api/events/${eventId}`, {
        method: 'DELETE',
        headers: { 'x-workspace-token': 'x'.repeat(32) },
      }),
      { params: Promise.resolve({ eventId }) },
      {
        consumeBudget: vi.fn().mockResolvedValue(true),
        delete: deletion,
      },
    );

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(deletion).toHaveBeenCalledTimes(1);
  });
});
