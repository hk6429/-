import { describe, expect, it } from "vitest";
import { openDB } from "idb";
import { createEmptyCase, type LocalCase } from "@/lib/domain/case";
import {
  decryptJson,
  encryptJson,
  type EncryptedEnvelope,
} from "@/lib/security/crypto";
import { LocalVault } from "@/lib/storage/vault";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (condition()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  throw new Error("Timed out waiting for condition");
}

function envelopeFor(call: number): EncryptedEnvelope {
  return {
    version: 1,
    salt: "test-salt",
    iv: "test-iv",
    ciphertext: `encrypted-call-${call}`,
  };
}

describe("LocalVault", () => {
  it("stores only encrypted case payloads", async () => {
    const vault = new LocalVault("test-vault");
    const item = createEmptyCase("case-1", new Date(0).toISOString());
    item.status = "contacted";
    item.followUpAt = "2026-08-01";
    item.observableFacts = "王小明今天未交作業";

    await vault.save(item, "device password");

    const raw = JSON.parse(await vault.readRaw("case-1")) as Record<
      string,
      unknown
    >;
    expect(Object.keys(raw).sort()).toEqual(["envelope", "localId"]);
    expect(JSON.stringify(raw)).not.toContain("王小明");
    expect(JSON.stringify(raw)).not.toContain("contacted");
    expect(JSON.stringify(raw)).not.toContain("2026-08-01");
    expect(
      (await vault.load("case-1", "device password"))?.observableFacts,
    ).toContain("未交作業");
  });

  it("lists decrypted cases by follow-up date with undated cases last", async () => {
    const vault = new LocalVault("test-vault-list");
    const early = createEmptyCase("early", new Date(0).toISOString());
    early.followUpAt = "2026-08-01";
    early.observableFacts = "最早追蹤的加密內容";
    const later = createEmptyCase("later", new Date(0).toISOString());
    later.followUpAt = "2026-08-15";
    later.observableFacts = "稍後追蹤的加密內容";
    const undated = createEmptyCase("undated", new Date(0).toISOString());
    undated.observableFacts = "尚未排定的加密內容";

    await Promise.all([
      vault.save(later, "device password"),
      vault.save(undated, "device password"),
      vault.save(early, "device password"),
    ]);

    const listed = await vault.list("device password");

    expect(listed.map((item) => item.localId)).toEqual([
      "early",
      "later",
      "undated",
    ]);
    expect(listed.map((item) => item.observableFacts)).toEqual([
      "最早追蹤的加密內容",
      "稍後追蹤的加密內容",
      "尚未排定的加密內容",
    ]);
  });

  it("atomically replaces all cases without calling per-item save", async () => {
    const vault = new LocalVault(`test-vault-replace-${crypto.randomUUID()}`);
    const old = createEmptyCase("old-case", new Date(0).toISOString());
    old.observableFacts = "舊案件敏感內容";
    await vault.save(old, "device password");
    const first = createEmptyCase("new-one", new Date(1).toISOString());
    first.observableFacts = "新案件一";
    const second = createEmptyCase("new-two", new Date(2).toISOString());
    second.observableFacts = "新案件二";

    await vault.replaceAll([first, second], "new device password");

    expect(await vault.listIds()).toEqual(["new-one", "new-two"]);
    await expect(vault.list("new device password")).resolves.toHaveLength(2);
    const raw = await vault.readAllRaw();
    expect(raw).not.toContain("舊案件敏感內容");
    expect(raw).not.toContain("新案件一");
    expect(raw).not.toContain("新案件二");
  });

  it("keeps the old raw bytes when replacement encryption fails", async () => {
    const name = `test-vault-replace-encryption-${crypto.randomUUID()}`;
    const original = new LocalVault(name);
    const old = createEmptyCase("old-case", new Date(0).toISOString());
    await original.save(old, "device password");
    const before = await original.readAllRaw();
    let calls = 0;
    const failing = new LocalVault(name, {
      encryptJson: async () => {
        calls += 1;
        if (calls === 2) throw new Error("encryption failed");
        return envelopeFor(calls);
      },
      decryptJson: async <T>() => old as T,
    });
    const replacements = [
      createEmptyCase("new-one", new Date(1).toISOString()),
      createEmptyCase("new-two", new Date(2).toISOString()),
    ];

    await expect(
      failing.replaceAll(replacements, "new device password"),
    ).rejects.toThrow("encryption failed");

    expect(await original.readAllRaw()).toBe(before);
  });

  it("rolls back the clear when a replacement record cannot be written", async () => {
    const name = `test-vault-replace-write-${crypto.randomUUID()}`;
    const original = new LocalVault(name);
    const old = createEmptyCase("old-case", new Date(0).toISOString());
    await original.save(old, "device password");
    const before = await original.readAllRaw();
    const failing = new LocalVault(name, {
      encryptJson: async () =>
        ({
          ...envelopeFor(1),
          ciphertext: (() => "not cloneable") as unknown as string,
        }),
      decryptJson: async <T>() => old as T,
    });

    await expect(
      failing.replaceAll(
        [createEmptyCase("new-one", new Date(1).toISOString())],
        "new device password",
      ),
    ).rejects.toThrow();

    expect(await original.readAllRaw()).toBe(before);
  });

  it("rejects duplicate replacement ids before changing stored data", async () => {
    const vault = new LocalVault(`test-vault-duplicate-${crypto.randomUUID()}`);
    const old = createEmptyCase("old-case", new Date(0).toISOString());
    await vault.save(old, "device password");
    const before = await vault.readAllRaw();
    const duplicate = createEmptyCase("duplicate", new Date(1).toISOString());

    await expect(
      vault.replaceAll([duplicate, duplicate], "new device password"),
    ).rejects.toThrow("重複");
    expect(await vault.readAllRaw()).toBe(before);
  });

  it("serializes replace encryption and a save from another instance of the same database", async () => {
    const name = `test-vault-shared-barrier-${crypto.randomUUID()}`;
    const password = "shared device password";
    const initial = new LocalVault(name);
    await initial.save(
      createEmptyCase("old-case", new Date(0).toISOString()),
      password,
    );
    const gate = deferred();
    let replacementEncryptionStarted = false;
    const replacingVault = new LocalVault(name, {
      encryptJson: async (value, activePassword) => {
        replacementEncryptionStarted = true;
        await gate.promise;
        return encryptJson(value, activePassword);
      },
      decryptJson,
    });
    const savingVault = new LocalVault(name);
    const replacement = createEmptyCase(
      "replacement",
      new Date(1).toISOString(),
    );
    const concurrent = createEmptyCase(
      "concurrent-save",
      new Date(2).toISOString(),
    );

    const replacing = replacingVault.replaceAll([replacement], password);
    await waitFor(() => replacementEncryptionStarted);
    const saving = savingVault.save(concurrent, password);
    gate.resolve();
    await Promise.all([replacing, saving]);

    expect(
      (await initial.list(password)).map(({ localId }) => localId).sort(),
    ).toEqual(["concurrent-save", "replacement"]);
  });

  it("restores the exact encrypted snapshot when an external commit fails", async () => {
    const vault = new LocalVault(
      `test-vault-commit-rollback-${crypto.randomUUID()}`,
    );
    const old = createEmptyCase("old-case", new Date(0).toISOString());
    old.observableFacts = "原本仍可用舊密碼讀取";
    await vault.save(old, "old device password");
    const before = await vault.readAllRaw();
    const replacement = createEmptyCase(
      "replacement",
      new Date(1).toISOString(),
    );

    await expect(
      vault.replaceAllWithCommit(
        [replacement],
        "new device password",
        async () => {
          throw new Error("verifier write failed");
        },
      ),
    ).rejects.toThrow("verifier write failed");

    expect(await vault.readAllRaw()).toBe(before);
    await expect(vault.list("old device password")).resolves.toMatchObject([
      { localId: "old-case", observableFacts: "原本仍可用舊密碼讀取" },
    ]);
  });

  it("migrates version-one cases without losing encrypted sorting data", async () => {
    const databaseName = `test-vault-migration-${crypto.randomUUID()}`;
    const password = "device password";
    const later = createEmptyCase("later-v1", new Date(0).toISOString());
    later.status = "contacted";
    later.followUpAt = "2026-08-15";
    later.observableFacts = "既有版本的加密案件";
    const early = createEmptyCase("early-v1", new Date(0).toISOString());
    early.status = "completed";
    early.followUpAt = "2026-08-01";
    early.observableFacts = "應先顯示的既有案件";
    const oldDatabase = await openDB(databaseName, 1, {
      upgrade(database) {
        const store = database.createObjectStore("cases", {
          keyPath: "localId",
        });
        store.createIndex("status", "status");
        store.createIndex("followUpAt", "followUpAt");
      },
    });
    for (const item of [later, early]) {
      await oldDatabase.put("cases", {
        localId: item.localId,
        status: item.status,
        followUpAt: item.followUpAt,
        envelope: await encryptJson(item, password),
      });
    }
    oldDatabase.close();

    const upgradedVault = new LocalVault(databaseName);

    await expect(
      upgradedVault.list("incorrect device password"),
    ).rejects.toThrow();
    await expect(upgradedVault.list(password)).resolves.toMatchObject([
      { localId: "early-v1", observableFacts: "應先顯示的既有案件" },
      { localId: "later-v1", observableFacts: "既有版本的加密案件" },
    ]);
    for (const localId of ["early-v1", "later-v1"]) {
      const raw = JSON.parse(await upgradedVault.readRaw(localId)) as Record<
        string,
        unknown
      >;
      expect(Object.keys(raw).sort()).toEqual(["envelope", "localId"]);
      expect(JSON.stringify(raw)).not.toContain("contacted");
      expect(JSON.stringify(raw)).not.toContain("completed");
      expect(JSON.stringify(raw)).not.toContain("2026-08-");
    }
    const upgradedDatabase = await openDB(databaseName);
    expect(
      Array.from(
        upgradedDatabase.transaction("cases").objectStore("cases").indexNames,
      ),
    ).toEqual([]);
    upgradedDatabase.close();
  });

  it("keeps the latest snapshot when the same case is saved rapidly", async () => {
    const vault = new LocalVault("test-vault-save-order");
    const first = createEmptyCase("case-rapid", new Date(0).toISOString());
    first.observableFacts = `第一個-${"x".repeat(8 * 1024 * 1024)}`;
    const second = {
      ...first,
      observableFacts: "第二個",
      updatedAt: new Date(1).toISOString(),
    };

    const firstSave = vault.save(first, "device password");
    const secondSave = vault.save(second, "device password");
    await Promise.all([firstSave, secondSave]);

    const loaded = await vault.load("case-rapid", "device password");
    expect(loaded?.observableFacts === "第二個").toBe(true);
    expect(loaded?.updatedAt).toBe(new Date(1).toISOString());
  });

  it("coalesces burst saves to the first and latest snapshots", async () => {
    const firstGate = deferred();
    const latestGate = deferred();
    const encrypted: LocalCase[] = [];
    const values = new Map<string, LocalCase>();
    const vault = new LocalVault("test-vault-coalesce", {
      encryptJson: async (value) => {
        const item = value as LocalCase;
        encrypted.push(item);
        const call = encrypted.length;
        await [firstGate.promise, latestGate.promise][call - 1];
        const envelope = envelopeFor(call);
        values.set(envelope.ciphertext, item);
        return envelope;
      },
      decryptJson: async <T>(envelope: EncryptedEnvelope) =>
        values.get(envelope.ciphertext) as T,
    });
    const first = createEmptyCase("case-burst", new Date(0).toISOString());
    first.observableFacts = "第一筆";
    const middle = { ...first, observableFacts: "中間筆" };
    const latest = { ...first, observableFacts: "最新筆" };
    let resolvedSaves = 0;
    const trackResolution = (save: Promise<void>) =>
      save.then(() => {
        resolvedSaves += 1;
      });

    const firstSave = trackResolution(vault.save(first, "device password"));
    await waitFor(() => encrypted.length === 1);
    const middleSave = trackResolution(vault.save(middle, "device password"));
    const latestSave = trackResolution(vault.save(latest, "device password"));

    expect(encrypted.map((item) => item.observableFacts)).toEqual(["第一筆"]);
    firstGate.resolve();
    await waitFor(() => encrypted.length === 2);
    expect(await vault.readRaw("case-burst")).toContain("encrypted-call-1");
    expect(encrypted.map((item) => item.observableFacts)).toEqual([
      "第一筆",
      "最新筆",
    ]);
    expect(resolvedSaves).toBe(0);

    latestGate.resolve();
    await Promise.all([firstSave, middleSave, latestSave]);

    expect(encrypted).toHaveLength(2);
    expect(resolvedSaves).toBe(3);
    expect(await vault.readRaw("case-burst")).toContain("encrypted-call-2");
    await expect(
      vault.load("case-burst", "device password"),
    ).resolves.toMatchObject({ observableFacts: "最新筆" });
  });

  it("does not resurrect a case when an earlier autosave finishes after delete", async () => {
    const gate = deferred();
    let encryptionStarted = false;
    const item = createEmptyCase("delete-race", new Date(0).toISOString());
    const vault = new LocalVault(`delete-race-${crypto.randomUUID()}`, {
      encryptJson: async () => {
        encryptionStarted = true;
        await gate.promise;
        return envelopeFor(1);
      },
      decryptJson: async <T>() => item as T,
    });
    const saving = vault.save(item, "device password");
    await waitFor(() => encryptionStarted);

    const deleting = vault.delete("delete-race");
    gate.resolve();
    await Promise.all([saving, deleting]);

    await expect(vault.load("delete-race", "device password")).resolves.toBeNull();
    expect(await vault.readRaw("delete-race")).toBeUndefined();
  });

  it("destroys the database without a pending save recreating cleared data", async () => {
    const name = `destroy-vault-${crypto.randomUUID()}`;
    const gate = deferred();
    let encryptionStarted = false;
    const item = createEmptyCase("pending-case", new Date(0).toISOString());
    const vault = new LocalVault(name, {
      encryptJson: async () => {
        encryptionStarted = true;
        await gate.promise;
        return envelopeFor(1);
      },
      decryptJson: async <T>() => item as T,
    });
    const saving = vault.save(item, "device password");
    await waitFor(() => encryptionStarted);

    const destroying = vault.destroy();
    gate.resolve();
    await Promise.allSettled([saving, destroying]);

    const reopened = new LocalVault(name);
    await expect(reopened.list("device password")).resolves.toEqual([]);
  });

  it("closes another same-name connection when destroying the database", async () => {
    const name = `destroy-shared-vault-${crypto.randomUUID()}`;
    const target = new LocalVault(name);
    const observer = new LocalVault(name);
    await observer.listIds();

    await target.destroy();

    const reopened = new LocalVault(name);
    await expect(reopened.listIds()).resolves.toEqual([]);
  });

  it("serializes same-database case mutations without losing either save", async () => {
    const blockedGate = deferred();
    const encryptedIds: string[] = [];
    const values = new Map<string, LocalCase>();
    let call = 0;
    const vault = new LocalVault("test-vault-independent", {
      encryptJson: async (value) => {
        const item = value as LocalCase;
        encryptedIds.push(item.localId);
        if (item.localId === "blocked") {
          await blockedGate.promise;
        }
        call += 1;
        const envelope = envelopeFor(call);
        values.set(envelope.ciphertext, item);
        return envelope;
      },
      decryptJson: async <T>(envelope: EncryptedEnvelope) =>
        values.get(envelope.ciphertext) as T,
    });
    const blocked = createEmptyCase("blocked", new Date(0).toISOString());
    const independent = createEmptyCase(
      "independent",
      new Date(0).toISOString(),
    );

    const blockedSave = vault.save(blocked, "device password");
    await waitFor(() => encryptedIds.includes("blocked"));
    const independentSave = vault.save(independent, "device password");

    expect(encryptedIds).not.toContain("independent");
    blockedGate.resolve();
    await Promise.all([blockedSave, independentSave]);
    expect(encryptedIds).toContain("independent");
  });

  it("rejects a failed burst together and allows a later retry", async () => {
    const firstGate = deferred();
    let attempts = 0;
    const values = new Map<string, LocalCase>();
    const vault = new LocalVault("test-vault-recovery", {
      encryptJson: async (value) => {
        attempts += 1;
        if (attempts === 1) {
          await firstGate.promise;
        } else if (attempts === 2) {
          throw new Error("encryption failed");
        }
        const envelope = envelopeFor(attempts);
        values.set(envelope.ciphertext, value as LocalCase);
        return envelope;
      },
      decryptJson: async <T>(envelope: EncryptedEnvelope) =>
        values.get(envelope.ciphertext) as T,
    });
    const first = createEmptyCase("case-recovery", new Date(0).toISOString());
    const middle = { ...first, observableFacts: "中間筆" };
    const latest = { ...first, observableFacts: "失敗的最新筆" };
    const recovered = { ...first, observableFacts: "恢復後內容" };

    const firstSave = vault.save(first, "device password");
    await waitFor(() => attempts === 1);
    const middleSave = vault.save(middle, "device password");
    const latestSave = vault.save(latest, "device password");
    firstGate.resolve();

    const failedBurst = await Promise.allSettled([
      firstSave,
      middleSave,
      latestSave,
    ]);

    expect(failedBurst.map((result) => result.status)).toEqual([
      "rejected",
      "rejected",
      "rejected",
    ]);
    expect(attempts).toBe(2);
    await expect(
      vault.save(recovered, "device password"),
    ).resolves.toBeUndefined();
    expect(attempts).toBe(3);
    await expect(
      vault.load("case-recovery", "device password"),
    ).resolves.toMatchObject({ observableFacts: "恢復後內容" });
  });
});
