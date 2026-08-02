import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  handleCreateWorkspace,
  handleDeleteWorkspace,
} from '@/app/api/workspaces/route';
import { consumeWorkspaceCreationBudget } from '@/lib/server/source-rate-limit';
import { createHmac } from 'node:crypto';

describe('workspace creation', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('returns the token once and stores only its hash', async () => {
    const request = new Request('https://example.test/api/workspaces', {
      method: 'POST',
      headers: { 'x-vercel-forwarded-for': '203.0.113.7' },
    });
    const consumeSourceBudget = vi.fn().mockResolvedValue(true);
    const insert = vi.fn().mockResolvedValue(undefined);
    const response = await handleCreateWorkspace(request, {
      consumeSourceBudget,
      insert,
    });
    const body = (await response.json()) as { token: string };

    expect(response.status).toBe(201);
    expect(body.token.length).toBeGreaterThanOrEqual(32);
    expect(consumeSourceBudget).toHaveBeenCalledWith(request);
    expect(insert).toHaveBeenCalledOnce();
    expect(consumeSourceBudget.mock.invocationCallOrder[0]).toBeLessThan(
      insert.mock.invocationCallOrder[0],
    );
    expect(insert.mock.calls[0][0]).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(insert.mock.calls)).not.toContain(body.token);
  });

  it('rejects a source over budget before inserting a workspace', async () => {
    const request = new Request('https://example.test/api/workspaces', {
      method: 'POST',
      headers: { 'x-vercel-forwarded-for': '203.0.113.7' },
    });
    const consumeSourceBudget = vi.fn().mockResolvedValue(false);
    const insert = vi.fn().mockResolvedValue(undefined);

    const response = await handleCreateWorkspace(request, {
      consumeSourceBudget,
      insert,
    });

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('3600');
    await expect(response.json()).resolves.toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: '工作區建立次數已達本小時上限',
      },
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it('creates a workspace from the Cloudflare client IP after HMAC limiting', async () => {
    vi.stubEnv('DEPLOYMENT_PLATFORM', 'cloudflare');
    const source = '203.0.113.8';
    const pepper = 'unit-test-pepper';
    const consume = vi.fn().mockResolvedValue(true);
    const insert = vi.fn().mockResolvedValue(undefined);
    const request = new Request('https://example.test/api/workspaces', {
      method: 'POST',
      headers: { 'cf-connecting-ip': source },
    });

    const response = await handleCreateWorkspace(request, {
      consumeSourceBudget: (incoming) =>
        consumeWorkspaceCreationBudget(incoming, { pepper, consume }),
      insert,
    });

    expect(response.status).toBe(201);
    expect(consume).toHaveBeenCalledWith(
      createHmac('sha256', pepper).update(source).digest('hex'),
      'workspace-create',
      5,
    );
    expect(insert).toHaveBeenCalledOnce();
  });

  it('deletes only the authenticated workspace and never reveals existence', async () => {
    const remove = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const requests = ['a'.repeat(32), 'b'.repeat(32)].map(
      (token) =>
        new Request('https://example.test/api/workspaces', {
          method: 'DELETE',
          headers: { 'x-workspace-token': token },
        }),
    );

    const responses = await Promise.all(
      requests.map((request) =>
        handleDeleteWorkspace(request, { delete: remove }),
      ),
    );

    expect(responses.map(({ status }) => status)).toEqual([204, 204]);
    await expect(Promise.all(responses.map((response) => response.text())))
      .resolves.toEqual(['', '']);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove.mock.calls[0][0]).toMatch(/^[a-f0-9]{64}$/);
    expect(remove.mock.calls[1][0]).toMatch(/^[a-f0-9]{64}$/);
    expect(remove.mock.calls[0][0]).not.toBe(remove.mock.calls[1][0]);
    expect(JSON.stringify(remove.mock.calls)).not.toContain('a'.repeat(32));
  });
});
