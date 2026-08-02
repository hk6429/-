import { deleteDB, openDB, type IDBPDatabase } from "idb";
import { sortDueCases, type LocalCase } from "@/lib/domain/case";
import {
  decryptJson,
  encryptJson,
  type EncryptedEnvelope,
} from "@/lib/security/crypto";

type StoredCase = {
  localId: string;
  envelope: EncryptedEnvelope;
};

type VersionOneStoredCase = StoredCase & {
  status: LocalCase["status"];
  followUpAt: string | null;
};

export type VaultRecoveryMarker = {
  key: "pending-recovery";
  operationId: string;
  pendingVerifier: string;
  originalCases: StoredCase[];
};

type VaultCrypto = {
  encryptJson(value: unknown, password: string): Promise<EncryptedEnvelope>;
  decryptJson<T>(
    envelope: EncryptedEnvelope,
    password: string,
  ): Promise<T>;
};

type SaveRequest = {
  item: LocalCase;
  password: string;
};

type SaveWaiter = {
  resolve: () => void;
  reject: (reason: unknown) => void;
};

type SaveState = {
  pending: SaveRequest | null;
  waiters: SaveWaiter[];
};

const defaultVaultCrypto: VaultCrypto = {
  encryptJson,
  decryptJson,
};
const mutationBarriers = new Map<string, Promise<void>>();
const deletedCaseIds = new Map<string, Set<string>>();
const databaseGenerations = new Map<string, number>();

async function withMutationBarrier<T>(
  name: string,
  mutation: () => Promise<T>,
): Promise<T> {
  const previous = mutationBarriers.get(name) ?? Promise.resolve();
  const running = previous.catch(() => undefined).then(mutation);
  const settled = running.then(
    () => undefined,
    () => undefined,
  );
  mutationBarriers.set(name, settled);
  try {
    return await running;
  } finally {
    if (mutationBarriers.get(name) === settled) {
      mutationBarriers.delete(name);
    }
  }
}

export class LocalVault {
  private dbPromise: Promise<IDBPDatabase>;
  private saveStates = new Map<string, SaveState>();
  private readonly generation: number;
  private closed = false;

  constructor(
    private readonly name = "parent-teacher-navigator",
    private readonly vaultCrypto: VaultCrypto = defaultVaultCrypto,
  ) {
    this.generation = databaseGenerations.get(this.name) ?? 0;
    this.dbPromise = openDB(this.name, 3, {
      blocking(_currentVersion, _blockedVersion, event) {
        (event.target as IDBDatabase | null)?.close();
      },
      upgrade(db, _oldVersion, _newVersion, transaction) {
        const store = db.objectStoreNames.contains("cases")
          ? transaction.objectStore("cases")
          : db.createObjectStore("cases", { keyPath: "localId" });
        for (const indexName of ["status", "followUpAt"]) {
          if (store.indexNames.contains(indexName)) {
            store.deleteIndex(indexName);
          }
        }
        void store.openCursor().then(async function migrateVersionOneCase(
          cursor,
        ): Promise<void> {
          if (!cursor) {
            return;
          }
          const stored = cursor.value as VersionOneStoredCase;
          await cursor.update({
            localId: stored.localId,
            envelope: stored.envelope,
          } satisfies StoredCase);
          await migrateVersionOneCase(await cursor.continue());
        });
        if (!db.objectStoreNames.contains("meta")) {
          db.createObjectStore("meta", { keyPath: "key" });
        }
      },
    });
  }

  async save(item: LocalCase, password: string): Promise<void> {
    if (!this.isActive()) throw new Error("本機儲存空間已關閉");
    return new Promise<void>((resolve, reject) => {
      const request = { item, password };
      const existing = this.saveStates.get(item.localId);

      if (existing) {
        existing.pending = request;
        existing.waiters.push({ resolve, reject });
        return;
      }

      const state: SaveState = {
        pending: null,
        waiters: [{ resolve, reject }],
      };
      this.saveStates.set(item.localId, state);
      void this.runSaveState(item.localId, state, request);
    });
  }

  private async runSaveState(
    localId: string,
    state: SaveState,
    initial: SaveRequest,
  ): Promise<void> {
    try {
      let request: SaveRequest | null = initial;

      while (request) {
        await this.writeCase(request.item, request.password);
        request = state.pending;
        state.pending = null;
      }

      if (this.saveStates.get(localId) === state) {
        this.saveStates.delete(localId);
      }
      for (const waiter of state.waiters) {
        waiter.resolve();
      }
    } catch (error) {
      if (this.saveStates.get(localId) === state) {
        this.saveStates.delete(localId);
      }
      state.pending = null;
      for (const waiter of state.waiters) {
        waiter.reject(error);
      }
    }
  }

  private async writeCase(item: LocalCase, password: string): Promise<void> {
    await withMutationBarrier(this.name, async () => {
      if (!this.canWrite(item.localId)) return;
      const db = await this.dbPromise;
      const envelope = await this.vaultCrypto.encryptJson(item, password);
      if (!this.canWrite(item.localId)) return;
      await db.put("cases", {
        localId: item.localId,
        envelope,
      } satisfies StoredCase);
    });
  }

  async delete(localId: string): Promise<void> {
    if (!this.isActive()) throw new Error("本機儲存空間已關閉");
    this.deletedIds().add(localId);
    await withMutationBarrier(this.name, async () => {
      if (!this.isActive()) return;
      const db = await this.dbPromise;
      await db.delete("cases", localId);
    });
  }

  async destroy(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    databaseGenerations.set(this.name, this.generation + 1);
    await withMutationBarrier(this.name, async () => {
      const db = await this.dbPromise;
      await db.clear("cases");
      db.close();
      await deleteDB(this.name);
      deletedCaseIds.delete(this.name);
    });
  }

  async load(localId: string, password: string): Promise<LocalCase | null> {
    const db = await this.dbPromise;
    const stored = (await db.get(
      "cases",
      localId,
    )) as StoredCase | undefined;

    return stored
      ? this.vaultCrypto.decryptJson<LocalCase>(stored.envelope, password)
      : null;
  }

  async list(password: string): Promise<LocalCase[]> {
    const db = await this.dbPromise;
    const stored = (await db.getAll("cases")) as StoredCase[];
    const items = await Promise.all(
      stored.map(({ envelope }) =>
        this.vaultCrypto.decryptJson<LocalCase>(envelope, password),
      ),
    );

    return sortDueCases(items);
  }

  async listIds(): Promise<string[]> {
    const db = await this.dbPromise;
    return (await db.getAllKeys("cases")).map(String);
  }

  async replaceAll(items: LocalCase[], password: string): Promise<void> {
    if (!this.isActive()) throw new Error("本機儲存空間已關閉");
    await withMutationBarrier(this.name, async () => {
      await this.replaceAllWithinBarrier(items, password);
      deletedCaseIds.delete(this.name);
    });
  }

  async replaceAllWithCommit(
    items: LocalCase[],
    password: string,
    commit: () => Promise<void>,
    isActive: () => boolean = () => true,
  ): Promise<void> {
    if (!this.isActive()) throw new Error("本機儲存空間已關閉");
    await withMutationBarrier(this.name, async () => {
      const db = await this.dbPromise;
      const original = (await db.getAll("cases")) as StoredCase[];
      await this.replaceAllWithinBarrier(items, password, isActive);
      try {
        await commit();
        if (!isActive()) throw new Error("復原作業已中止");
        deletedCaseIds.delete(this.name);
      } catch (error) {
        await this.replaceStoredCases(original);
        throw error;
      }
    });
  }

  async stageRecovery(
    items: LocalCase[],
    password: string,
    marker: Pick<VaultRecoveryMarker, "operationId" | "pendingVerifier">,
    isActive: () => boolean = () => true,
  ): Promise<void> {
    if (!this.isActive()) throw new Error("本機儲存空間已關閉");
    await withMutationBarrier(this.name, async () => {
      const stored = await this.encryptReplacementCases(
        items,
        password,
        isActive,
      );
      const db = await this.dbPromise;
      const transaction = db.transaction(["cases", "meta"], "readwrite");
      const casesStore = transaction.objectStore("cases");
      const metaStore = transaction.objectStore("meta");
      try {
        const originalCases = (await casesStore.getAll()) as StoredCase[];
        if (!isActive()) throw new Error("復原作業已中止");
        await casesStore.clear();
        for (const record of stored) {
          if (!isActive()) throw new Error("復原作業已中止");
          await casesStore.put(record);
        }
        await metaStore.put({
          key: "pending-recovery",
          operationId: marker.operationId,
          pendingVerifier: marker.pendingVerifier,
          originalCases,
        } satisfies VaultRecoveryMarker);
        if (!isActive()) throw new Error("復原作業已中止");
        await transaction.done;
      } catch (error) {
        try {
          transaction.abort();
        } catch {
          // The browser may already have aborted the transaction.
        }
        await transaction.done.catch(() => undefined);
        throw error;
      }
    });
  }

  async readRecoveryMarker(): Promise<VaultRecoveryMarker | null> {
    const db = await this.dbPromise;
    const marker = (await db.get(
      "meta",
      "pending-recovery",
    )) as VaultRecoveryMarker | undefined;
    return marker ?? null;
  }

  async finalizeRecovery(operationId: string): Promise<void> {
    await withMutationBarrier(this.name, async () => {
      const db = await this.dbPromise;
      const transaction = db.transaction("meta", "readwrite");
      const store = transaction.objectStore("meta");
      const marker = (await store.get(
        "pending-recovery",
      )) as VaultRecoveryMarker | undefined;
      if (marker?.operationId === operationId) {
        await store.delete("pending-recovery");
      }
      await transaction.done;
    });
  }

  async rollbackRecovery(operationId: string): Promise<void> {
    await withMutationBarrier(this.name, async () => {
      const db = await this.dbPromise;
      const transaction = db.transaction(["cases", "meta"], "readwrite");
      const casesStore = transaction.objectStore("cases");
      const metaStore = transaction.objectStore("meta");
      const marker = (await metaStore.get(
        "pending-recovery",
      )) as VaultRecoveryMarker | undefined;
      if (!marker || marker.operationId !== operationId) {
        await transaction.done;
        return;
      }
      try {
        await casesStore.clear();
        for (const record of marker.originalCases) {
          await casesStore.put(record);
        }
        await metaStore.delete("pending-recovery");
        await transaction.done;
      } catch (error) {
        try {
          transaction.abort();
        } catch {
          // The browser may already have aborted the transaction.
        }
        await transaction.done.catch(() => undefined);
        throw error;
      }
    });
  }

  private async replaceAllWithinBarrier(
    items: LocalCase[],
    password: string,
    isActive: () => boolean = () => true,
  ): Promise<void> {
    const stored = await this.encryptReplacementCases(
      items,
      password,
      isActive,
    );
    await this.replaceStoredCases(stored, isActive);
  }

  private async encryptReplacementCases(
    items: LocalCase[],
    password: string,
    isActive: () => boolean,
  ): Promise<StoredCase[]> {
    const ids = items.map(({ localId }) => localId);
    if (
      ids.some((localId) => typeof localId !== "string" || !localId) ||
      new Set(ids).size !== ids.length
    ) {
      throw new Error("備份案件識別碼無效或重複");
    }
    const stored = await Promise.all(
      items.map(async (item) => ({
        localId: item.localId,
        envelope: await this.vaultCrypto.encryptJson(item, password),
      }) satisfies StoredCase),
    );
    if (!isActive()) throw new Error("復原作業已中止");
    return stored;
  }

  private async replaceStoredCases(
    stored: StoredCase[],
    isActive: () => boolean = () => true,
  ): Promise<void> {
    const db = await this.dbPromise;
    const transaction = db.transaction("cases", "readwrite");
    const store = transaction.objectStore("cases");
    try {
      await store.clear();
      for (const record of stored) {
        if (!isActive()) throw new Error("復原作業已中止");
        await store.put(record);
      }
      if (!isActive()) throw new Error("復原作業已中止");
      await transaction.done;
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        // The browser may already have aborted the transaction.
      }
      await transaction.done.catch(() => undefined);
      throw error;
    }
  }

  async readAllRaw(): Promise<string> {
    const db = await this.dbPromise;
    return JSON.stringify(await db.getAll("cases"));
  }

  async readRaw(localId: string): Promise<string> {
    const db = await this.dbPromise;
    return JSON.stringify(await db.get("cases", localId));
  }

  private isActive(): boolean {
    return (
      !this.closed &&
      (databaseGenerations.get(this.name) ?? 0) === this.generation
    );
  }

  private deletedIds(): Set<string> {
    const existing = deletedCaseIds.get(this.name);
    if (existing) return existing;
    const created = new Set<string>();
    deletedCaseIds.set(this.name, created);
    return created;
  }

  private canWrite(localId: string): boolean {
    return this.isActive() && !this.deletedIds().has(localId);
  }
}
