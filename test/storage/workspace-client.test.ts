import { describe, expect, it, vi } from 'vitest';
import {
  WORKSPACE_STORAGE_KEY,
  WorkspaceClient,
} from '@/lib/storage/workspace-client';
import { installTestLocalStorage } from '../support/local-storage';

describe('browser workspace client', () => {
  it('creates and restores a workspace token without plaintext storage', async () => {
    const storage = installTestLocalStorage();
    const token = 'workspace-secret-token-that-is-long-enough';
    const fetcher = vi.fn().mockResolvedValue(
      Response.json({ token }, { status: 201 }),
    );
    const client = new WorkspaceClient(storage, fetcher);

    await expect(
      client.ensureToken('teacher-passphrase'),
    ).resolves.toBe(token);
    const stored = storage.getItem(WORKSPACE_STORAGE_KEY);
    expect(stored).not.toContain(token);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await expect(
      new WorkspaceClient(storage, fetcher).getToken('teacher-passphrase'),
    ).resolves.toBe(token);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('reports a damaged encrypted token without blocking local storage', async () => {
    const storage = installTestLocalStorage();
    storage.setItem(WORKSPACE_STORAGE_KEY, '{"broken":true}');
    const client = new WorkspaceClient(storage, vi.fn());

    await expect(client.getToken('teacher-passphrase')).rejects.toThrow(
      '同步憑證',
    );
  });

  it('calls a browser fetcher without binding it to WorkspaceClient', async () => {
    const storage = installTestLocalStorage();
    const token = 'workspace-secret-token-that-is-long-enough';
    const fetcher = vi.fn(function (this: unknown) {
      if (this instanceof WorkspaceClient) {
        throw new TypeError('Illegal invocation');
      }
      return Promise.resolve(Response.json({ token }, { status: 201 }));
    }) as unknown as typeof fetch;

    await expect(
      new WorkspaceClient(storage, fetcher).ensureToken(
        'teacher-passphrase',
      ),
    ).resolves.toBe(token);
  });

  it('authenticates an idempotent workspace deletion without exposing the token', async () => {
    const storage = installTestLocalStorage();
    const token = 'workspace-secret-token-that-is-long-enough';
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ token }, { status: 201 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const client = new WorkspaceClient(storage, fetcher);
    await client.ensureToken('teacher-passphrase');

    await client.deleteWorkspace('teacher-passphrase');

    expect(fetcher).toHaveBeenLastCalledWith('/api/workspaces', {
      method: 'DELETE',
      headers: { 'x-workspace-token': token },
    });
    expect(storage.getItem(WORKSPACE_STORAGE_KEY)).not.toContain(token);
  });
});
