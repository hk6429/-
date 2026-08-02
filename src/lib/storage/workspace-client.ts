import {
  decryptJson,
  encryptJson,
  type EncryptedEnvelope,
} from '@/lib/security/crypto';

export const WORKSPACE_STORAGE_KEY =
  'parent-teacher-navigator.workspace-token.v1';

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  }
}

export function hasEncryptedWorkspaceToken(storage: Storage): boolean {
  try {
    const source = storage.getItem(WORKSPACE_STORAGE_KEY);
    if (source === null) return false;
    const envelope = JSON.parse(source) as Partial<EncryptedEnvelope>;
    return (
      envelope.version === 1 &&
      typeof envelope.salt === 'string' &&
      envelope.salt.length > 0 &&
      typeof envelope.iv === 'string' &&
      envelope.iv.length > 0 &&
      typeof envelope.ciphertext === 'string' &&
      envelope.ciphertext.length > 0
    );
  } catch {
    return false;
  }
}

export class WorkspaceClient {
  private pendingToken: Promise<string> | null = null;
  private pendingSignal: AbortSignal | undefined;

  constructor(
    private readonly storage: Storage,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async getToken(password: string): Promise<string | null> {
    const source = this.storage.getItem(WORKSPACE_STORAGE_KEY);
    if (source === null) return null;
    try {
      const envelope = JSON.parse(source) as EncryptedEnvelope;
      const token = await decryptJson<unknown>(envelope, password);
      if (typeof token !== 'string' || token.length < 32) {
        throw new Error('invalid token');
      }
      return token;
    } catch {
      throw new Error('同步憑證已損壞，請重新建立工作區');
    }
  }

  async ensureToken(
    password: string,
    signal?: AbortSignal,
  ): Promise<string> {
    throwIfAborted(signal);
    if (this.pendingToken) {
      const pendingSignal = this.pendingSignal;
      try {
        return await this.pendingToken;
      } catch (error) {
        throwIfAborted(signal);
        if (!pendingSignal?.aborted) throw error;
      }
    }
    this.pendingSignal = signal;
    this.pendingToken = this.createOrRestoreToken(password, signal)
      .finally(() => {
        this.pendingToken = null;
        this.pendingSignal = undefined;
      });
    return this.pendingToken;
  }

  async deleteWorkspace(password: string): Promise<void> {
    const token = await this.getToken(password);
    if (!token) throw new Error('找不到可刪除的同步工作區');
    const response = await this.fetcher('/api/workspaces', {
      method: 'DELETE',
      headers: { 'x-workspace-token': token },
    });
    if (!response.ok) throw new Error('目前無法刪除同步工作區');
  }

  private async createOrRestoreToken(
    password: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const existing = await this.getToken(password);
    throwIfAborted(signal);
    if (existing) return existing;

    const fetcher = this.fetcher;
    const response = await fetcher('/api/workspaces', {
      method: 'POST',
      signal,
    });
    throwIfAborted(signal);
    if (!response.ok) throw new Error('目前無法建立同步工作區');
    const body = (await response.json()) as { token?: unknown };
    throwIfAborted(signal);
    if (typeof body.token !== 'string' || body.token.length < 32) {
      throw new Error('同步服務回應格式不符');
    }
    const envelope = await encryptJson(body.token, password);
    this.storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(envelope));
    return body.token;
  }
}
