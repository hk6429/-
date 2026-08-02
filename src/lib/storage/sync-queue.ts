import { deleteDB, openDB, type IDBPDatabase } from 'idb';
import { z } from 'zod';

const categorySchema = z.enum([
  'learning',
  'behavior',
  'attendance',
  'peer',
  'other',
]);
const statusSchema = z.enum([
  'contacted',
  'observing',
  'contact_again',
  'referred',
  'completed',
]);
const eventPathSchema = z
  .string()
  .regex(/^\/api\/events\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
const retrySchema = {
  attempts: z.number().int().nonnegative().optional(),
  nextAttemptAt: z.number().nonnegative().optional(),
};
const postSchema = z
  .object({
    id: z.uuid(),
    method: z.literal('POST'),
    path: z.literal('/api/events'),
    body: z
      .object({
        eventId: z.uuid(),
        category: categorySchema,
        status: z.literal('contacted'),
        followUpAt: z.iso.date().nullable(),
        clientUpdatedAt: z.iso.datetime(),
      })
      .strict(),
    ...retrySchema,
  })
  .strict();
const patchSchema = z
  .object({
    id: z.uuid(),
    method: z.literal('PATCH'),
    path: eventPathSchema,
    body: z
      .object({
        status: statusSchema,
        followUpAt: z.iso.date().nullable(),
        clientUpdatedAt: z.iso.datetime(),
      })
      .strict(),
    ...retrySchema,
  })
  .strict();
const deleteSchema = z
  .object({
    id: z.uuid(),
    method: z.literal('DELETE'),
    path: eventPathSchema,
    ...retrySchema,
  })
  .strict();
const queuedChangeSchema = z.discriminatedUnion('method', [
  postSchema,
  patchSchema,
  deleteSchema,
]);

export type QueuedChange = z.input<typeof queuedChangeSchema>;
export type DeadLetter = {
  id: string;
  reason:
    | 'INVALID_RECORD'
    | 'HTTP_400'
    | 'HTTP_401'
    | 'HTTP_403'
    | 'HTTP_404'
    | 'HTTP_409'
    | 'HTTP_422'
    | 'HTTP_OTHER';
};
type StoredChange = z.output<typeof queuedChangeSchema> & {
  attempts: number;
  nextAttemptAt: number;
  leaseOwner?: string;
  leasedUntil?: number;
};
type TokenProvider =
  | string
  | null
  | (() => string | null | Promise<string | null>);
type FlushOptions = {
  signal?: AbortSignal;
  isSessionActive?: () => boolean;
};

const DB_VERSION = 2;
const LEASE_MS = 30_000;
const storedFields = {
  attempts: z.number().int().nonnegative(),
  nextAttemptAt: z.number().nonnegative(),
  leaseOwner: z.string().optional(),
  leasedUntil: z.number().nonnegative().optional(),
};
const storedSchema = z.discriminatedUnion('method', [
  postSchema.extend(storedFields),
  patchSchema.extend(storedFields),
  deleteSchema.extend(storedFields),
]);

function eventIdOf(change: z.output<typeof queuedChangeSchema>): string {
  return change.method === 'POST'
    ? change.body.eventId
    : change.path.slice('/api/events/'.length);
}

function clientUpdatedAtOf(
  change: z.output<typeof queuedChangeSchema>,
): string {
  return change.method === 'DELETE'
    ? '9999-12-31T23:59:59.999Z'
    : change.body.clientUpdatedAt;
}

function deadLetterReason(status: number): DeadLetter['reason'] {
  if ([400, 401, 403, 404, 409, 422].includes(status)) {
    return `HTTP_${status}` as DeadLetter['reason'];
  }
  return 'HTTP_OTHER';
}

function retryDelay(
  response: Response | null,
  attempts: number,
  now: number,
): number {
  if (response?.status === 429) {
    const value = response.headers.get('retry-after');
    if (value) {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) {
        return seconds * 1_000;
      }
      const date = Date.parse(value);
      if (Number.isFinite(date)) {
        return Math.max(0, date - now);
      }
    }
  }
  return Math.min(60_000, 1_000 * 2 ** attempts);
}

function isRetryable(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export class SyncQueue {
  private dbPromise: Promise<IDBPDatabase> | null = null;
  private activeFlush: Promise<void> | null = null;
  private readonly owner = crypto.randomUUID();
  private closed = false;

  constructor(
    private readonly name = 'parent-teacher-navigator-sync',
  ) {}

  private getDb(): Promise<IDBPDatabase> {
    if (this.closed) throw new Error('同步佇列已關閉');
    if (typeof indexedDB === 'undefined') {
      throw new Error('IndexedDB is unavailable');
    }
    this.dbPromise ??= openDB(this.name, DB_VERSION, {
      blocking(_currentVersion, _blockedVersion, event) {
        (event.target as IDBDatabase | null)?.close();
      },
      upgrade(database) {
        if (!database.objectStoreNames.contains('sync')) {
          database.createObjectStore('sync', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('dead-letter')) {
          database.createObjectStore('dead-letter', { keyPath: 'id' });
        }
      },
    });
    return this.dbPromise;
  }

  async enqueue(input: QueuedChange): Promise<void> {
    const change = queuedChangeSchema.parse(input);
    const database = await this.getDb();
    const transaction = database.transaction('sync', 'readwrite');
    const store = transaction.objectStore('sync');
    const existing = (await store.getAll()) as unknown[];
    const eventId = eventIdOf(change);

    if (change.method === 'PATCH' || change.method === 'DELETE') {
      for (const record of existing) {
        const parsed = storedSchema.safeParse(record);
        if (
          parsed.success &&
          parsed.data.method === 'PATCH' &&
          eventIdOf(parsed.data) === eventId
        ) {
          await store.delete(parsed.data.id);
        }
      }
    }

    await store.put({
      ...change,
      attempts: change.attempts ?? 0,
      nextAttemptAt: change.nextAttemptAt ?? 0,
    } satisfies StoredChange);
    await transaction.done;
  }

  async size(): Promise<number> {
    return (await this.getDb()).count('sync');
  }

  async deadLetterCount(): Promise<number> {
    return (await this.getDb()).count('dead-letter');
  }

  async listDeadLetters(): Promise<DeadLetter[]> {
    return (await this.getDb()).getAll('dead-letter') as Promise<DeadLetter[]>;
  }

  async destroy(): Promise<void> {
    if (this.closed) return;
    const database = await this.getDb();
    this.closed = true;
    await this.activeFlush?.catch(() => undefined);
    const transaction = database.transaction(
      ['sync', 'dead-letter'],
      'readwrite',
    );
    await transaction.objectStore('sync').clear();
    await transaction.objectStore('dead-letter').clear();
    await transaction.done;
    database.close();
    this.dbPromise = null;
    await deleteDB(this.name);
  }

  async flush(
    fetcher: typeof fetch = fetch,
    now = Date.now(),
    tokenProvider: TokenProvider = null,
    options: FlushOptions = {},
  ): Promise<void> {
    if (this.activeFlush) return this.activeFlush;
    this.activeFlush = this.runFlush(
      fetcher,
      now,
      tokenProvider,
      options,
    ).finally(() => {
      this.activeFlush = null;
    });
    return this.activeFlush;
  }

  private async runFlush(
    fetcher: typeof fetch,
    now: number,
    tokenProvider: TokenProvider,
    options: FlushOptions,
  ): Promise<void> {
    const isActive = () =>
      !options.signal?.aborted &&
      (options.isSessionActive?.() ?? true);
    const token =
      typeof tokenProvider === 'function'
        ? await tokenProvider()
        : tokenProvider;
    if (!token || !isActive()) return;

    const claimed = await this.claim(now);
    const blockedEvents = new Set<string>();
    const releaseRemaining = async (from: number): Promise<void> => {
      for (const pending of claimed.slice(from)) {
        await this.releaseClaim(pending.id);
      }
    };
    for (const [index, change] of claimed.entries()) {
      if (!isActive()) {
        await releaseRemaining(index);
        return;
      }
      const eventId = eventIdOf(change);
      if (blockedEvents.has(eventId)) {
        await this.releaseClaim(change.id);
        continue;
      }
      let response: Response | null = null;
      try {
        response = await fetcher(change.path, {
          method: change.method,
          headers: {
            'content-type': 'application/json',
            'x-workspace-token': token,
          },
          body:
            change.method === 'DELETE'
              ? undefined
              : JSON.stringify(change.body),
          signal: options.signal,
        });
      } catch {
        // Network errors are retryable.
      }

      if (!isActive()) {
        if (response?.ok) {
          await this.removeClaim(change.id);
        } else {
          await this.releaseClaim(change.id);
        }
        await releaseRemaining(index + 1);
        return;
      }
      if (
        response?.ok ||
        (change.method === 'DELETE' && response?.status === 404)
      ) {
        await this.removeClaim(change.id);
      } else if (response && !isRetryable(response.status)) {
        blockedEvents.add(eventId);
        await this.moveClaimToDeadLetter(
          change.id,
          deadLetterReason(response.status),
        );
      } else {
        blockedEvents.add(eventId);
        await this.retryClaim(
          change,
          now + retryDelay(response, change.attempts + 1, now),
        );
      }
    }
  }

  private async claim(now: number): Promise<StoredChange[]> {
    const database = await this.getDb();
    const transaction = database.transaction(
      ['sync', 'dead-letter'],
      'readwrite',
    );
    const store = transaction.objectStore('sync');
    const dead = transaction.objectStore('dead-letter');
    const records = (await store.getAll()) as unknown[];
    const eligible: StoredChange[] = [];

    for (const record of records) {
      const parsed = storedSchema.safeParse(record);
      if (!parsed.success) {
        const candidateId =
          typeof record === 'object' &&
          record !== null &&
          'id' in record &&
          typeof record.id === 'string'
            ? record.id
            : null;
        const id = z.uuid().safeParse(candidateId).success
          ? (candidateId as string)
          : crypto.randomUUID();
        if (
          typeof record === 'object' &&
          record !== null &&
          'id' in record
        ) {
          await store.delete(record.id as IDBValidKey);
        }
        await dead.put({ id, reason: 'INVALID_RECORD' } satisfies DeadLetter);
        continue;
      }
      const change = parsed.data as StoredChange;
      if (
        change.nextAttemptAt > now ||
        (change.leasedUntil ?? 0) > now
      ) {
        continue;
      }
      const claimed = {
        ...change,
        leaseOwner: this.owner,
        leasedUntil: now + LEASE_MS,
      };
      await store.put(claimed);
      eligible.push(claimed);
    }
    await transaction.done;
    return eligible.sort((left, right) => {
      const event = eventIdOf(left).localeCompare(eventIdOf(right));
      if (event !== 0) return event;
      const rank = { POST: 0, PATCH: 1, DELETE: 2 };
      const operation = rank[left.method] - rank[right.method];
      return operation || clientUpdatedAtOf(left).localeCompare(
        clientUpdatedAtOf(right),
      );
    });
  }

  private async removeClaim(id: string): Promise<void> {
    const database = await this.getDb();
    const transaction = database.transaction('sync', 'readwrite');
    const store = transaction.objectStore('sync');
    const current = (await store.get(id)) as StoredChange | undefined;
    if (current?.leaseOwner === this.owner) await store.delete(id);
    await transaction.done;
  }

  private async releaseClaim(id: string): Promise<void> {
    const database = await this.getDb();
    const transaction = database.transaction('sync', 'readwrite');
    const store = transaction.objectStore('sync');
    const current = (await store.get(id)) as StoredChange | undefined;
    if (current?.leaseOwner === this.owner) {
      await store.put({
        ...current,
        leaseOwner: undefined,
        leasedUntil: undefined,
      });
    }
    await transaction.done;
  }

  private async moveClaimToDeadLetter(
    id: string,
    reason: DeadLetter['reason'],
  ): Promise<void> {
    const database = await this.getDb();
    const transaction = database.transaction(
      ['sync', 'dead-letter'],
      'readwrite',
    );
    const store = transaction.objectStore('sync');
    const current = (await store.get(id)) as StoredChange | undefined;
    if (current?.leaseOwner === this.owner) {
      await store.delete(id);
      await transaction
        .objectStore('dead-letter')
        .put({ id, reason } satisfies DeadLetter);
    }
    await transaction.done;
  }

  private async retryClaim(
    change: StoredChange,
    nextAttemptAt: number,
  ): Promise<void> {
    const database = await this.getDb();
    const transaction = database.transaction('sync', 'readwrite');
    const store = transaction.objectStore('sync');
    const current = (await store.get(change.id)) as StoredChange | undefined;
    if (current?.leaseOwner === this.owner) {
      await store.put({
        ...current,
        attempts: current.attempts + 1,
        nextAttemptAt,
        leaseOwner: undefined,
        leasedUntil: undefined,
      });
    }
    await transaction.done;
  }
}
