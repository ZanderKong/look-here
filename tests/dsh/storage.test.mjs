import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const CONSTANTS_SOURCE = readFileSync("src/shared/constants.js", "utf8");
const SOURCE = readFileSync("dsh/client/storage-adapter.js", "utf8");

const STORAGE_KEYS = {
  settings: "inlineai_settings",
  memories: "inlineai_memories",
  annotationBatches: "inlineai_annotation_batches",
  activeAnnotationBatches: "inlineai_active_annotation_batches"
};

function createSandbox({ sessionId = "sess-1", workspaceId = "ws-1" } = {}) {
  const store = new Map();
  const listeners = new Set();
  const sandbox = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
      removeItem: (key) => { store.delete(key); }
    },
    window: {
      addEventListener: (type, fn) => listeners.add(fn),
      removeEventListener: (type, fn) => listeners.delete(fn)
    },
    console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CONSTANTS_SOURCE, sandbox, { filename: "constants.js" });
  sandbox.DshSelectionAdapter = {
    currentSessionId: () => sessionId,
    currentWorkspaceId: () => workspaceId
  };
  vm.runInContext(SOURCE, sandbox, { filename: "storage-adapter.js" });
  return {
    adapter: sandbox.DshStorageAdapter,
    store,
    listeners,
    emitStorageEvent(key) {
      for (const fn of listeners) fn({ key });
    }
  };
}

function memory(id, scope, pageUrl, siteHost) {
  return { id, term: "t", termKey: "t", scope, pageUrl, siteHost, saved: true, cards: [] };
}

test("set shards memories by scope into session, workspace and global stores", async () => {
  const { adapter, store } = createSandbox();
  const memories = {
    "mem-a": memory("mem-a", "all", "", ""),
    "mem-b": memory("mem-b", "page", "dsh-session:sess-1", ""),
    "mem-c": memory("mem-c", "site", "", "dsh-workspace:ws-1"),
    "mem-d": memory("mem-d", "page", "dsh-session:sess-9", ""),
    "mem-e": memory("mem-e", "page", "https://example.com/page", "")
  };
  await adapter.set({ [STORAGE_KEYS.memories]: memories });

  assert.deepEqual(Object.keys(JSON.parse(store.get("look-here:dsh:global:inlineai_memories"))), ["mem-a", "mem-e"]);
  assert.deepEqual(Object.keys(JSON.parse(store.get("look-here:dsh:session:sess-1:inlineai_memories"))), ["mem-b"]);
  assert.deepEqual(Object.keys(JSON.parse(store.get("look-here:dsh:session:sess-9:inlineai_memories"))), ["mem-d"]);
  assert.deepEqual(Object.keys(JSON.parse(store.get("look-here:dsh:workspace:ws-1:inlineai_memories"))), ["mem-c"]);
});

test("get merges global, current workspace and current session shards", async () => {
  const { adapter, store } = createSandbox();
  store.set("look-here:dsh:global:inlineai_memories", JSON.stringify({ "mem-g": memory("mem-g", "all") }));
  store.set("look-here:dsh:workspace:ws-1:inlineai_memories", JSON.stringify({ "mem-w": memory("mem-w", "site") }));
  store.set("look-here:dsh:session:sess-1:inlineai_memories", JSON.stringify({ "mem-s": memory("mem-s", "page") }));
  store.set("look-here:dsh:session:sess-9:inlineai_memories", JSON.stringify({ "mem-other": memory("mem-other", "page") }));

  const result = await adapter.get([STORAGE_KEYS.memories]);
  assert.deepEqual(Object.keys(result[STORAGE_KEYS.memories]).sort(), ["mem-g", "mem-s", "mem-w"]);
});

test("session shard wins over workspace and global on collision", async () => {
  const { adapter, store } = createSandbox();
  store.set("look-here:dsh:global:inlineai_memories", JSON.stringify({ "mem-x": { id: "mem-x", note: "global" } }));
  store.set("look-here:dsh:workspace:ws-1:inlineai_memories", JSON.stringify({ "mem-x": { id: "mem-x", note: "workspace" } }));
  store.set("look-here:dsh:session:sess-1:inlineai_memories", JSON.stringify({ "mem-x": { id: "mem-x", note: "session" } }));
  const result = await adapter.get([STORAGE_KEYS.memories]);
  assert.equal(result[STORAGE_KEYS.memories]["mem-x"].note, "session");
});

test("annotation batches shard by pageKey session prefix", async () => {
  const { adapter, store } = createSandbox();
  const batches = {
    "batch-1": { id: "batch-1", pageKey: "dsh-session:sess-1" },
    "batch-2": { id: "batch-2", pageKey: "dsh-session:sess-3" },
    "batch-3": { id: "batch-3", pageKey: "https://example.com/" }
  };
  await adapter.set({ [STORAGE_KEYS.annotationBatches]: batches });
  assert.deepEqual(Object.keys(JSON.parse(store.get("look-here:dsh:global:inlineai_annotation_batches"))), ["batch-3"]);
  assert.deepEqual(Object.keys(JSON.parse(store.get("look-here:dsh:session:sess-1:inlineai_annotation_batches"))), ["batch-1"]);
  assert.deepEqual(Object.keys(JSON.parse(store.get("look-here:dsh:session:sess-3:inlineai_annotation_batches"))), ["batch-2"]);

  const result = await adapter.get([STORAGE_KEYS.annotationBatches]);
  assert.deepEqual(Object.keys(result[STORAGE_KEYS.annotationBatches]).sort(), ["batch-1", "batch-3"]);
});

test("active annotation batches split entries by pageKey session prefix", async () => {
  const { adapter, store } = createSandbox();
  const active = {
    "dsh-session:sess-1": "batch-1",
    "dsh-session:sess-8": "batch-8",
    "https://example.com/": "batch-3"
  };
  await adapter.set({ [STORAGE_KEYS.activeAnnotationBatches]: active });
  assert.deepEqual(JSON.parse(store.get("look-here:dsh:global:inlineai_active_annotation_batches")), { "https://example.com/": "batch-3" });
  assert.deepEqual(JSON.parse(store.get("look-here:dsh:session:sess-1:inlineai_active_annotation_batches")), { "dsh-session:sess-1": "batch-1" });

  const result = await adapter.get([STORAGE_KEYS.activeAnnotationBatches]);
  const got = result[STORAGE_KEYS.activeAnnotationBatches];
  assert.equal(got["dsh-session:sess-1"], "batch-1");
  assert.equal(got["https://example.com/"], "batch-3");
  assert.deepEqual(Object.keys(got).sort(), ["dsh-session:sess-1", "https://example.com/"]);
});

test("settings live in the global shard", async () => {
  const { adapter, store } = createSandbox();
  await adapter.set({ [STORAGE_KEYS.settings]: { language: "zh" } });
  assert.deepEqual(JSON.parse(store.get("look-here:dsh:global:inlineai_settings")), { language: "zh" });
  const result = await adapter.get([STORAGE_KEYS.settings]);
  assert.equal(JSON.stringify(result[STORAGE_KEYS.settings]), JSON.stringify({ language: "zh" }));
});

test("remove clears all shards of a logical key", async () => {
  const { adapter, store } = createSandbox();
  store.set("look-here:dsh:global:inlineai_memories", JSON.stringify({ a: 1 }));
  store.set("look-here:dsh:session:sess-1:inlineai_memories", JSON.stringify({ b: 2 }));
  store.set("look-here:dsh:workspace:ws-1:inlineai_memories", JSON.stringify({ c: 3 }));
  await adapter.remove([STORAGE_KEYS.memories]);
  assert.equal(store.has("look-here:dsh:global:inlineai_memories"), false);
  assert.equal(store.has("look-here:dsh:session:sess-1:inlineai_memories"), false);
  assert.equal(store.has("look-here:dsh:workspace:ws-1:inlineai_memories"), false);
});

test("onChanged re-merges shards and reports the logical key", async () => {
  const { adapter, store, emitStorageEvent } = createSandbox();
  const events = [];
  adapter.onChanged((changes, area) => events.push({ changes, area }));
  store.set("look-here:dsh:session:sess-1:inlineai_memories", JSON.stringify({ "mem-1": { id: "mem-1" } }));
  emitStorageEvent("look-here:dsh:session:sess-1:inlineai_memories");
  assert.equal(events.length, 1);
  assert.equal(events[0].area, "local");
  assert.deepEqual(Object.keys(events[0].changes["inlineai_memories"].newValue), ["mem-1"]);

  emitStorageEvent("look-here:dsh:session:sess-9:inlineai_memories");
  assert.equal(events.length, 1, "foreign session shards must not notify");
});

test("shard key parsing and prefix extraction", () => {
  const { adapter } = createSandbox();
  assert.equal(adapter.logicalKeyForShardKey("look-here:dsh:global:inlineai_settings"), "inlineai_settings");
  assert.equal(adapter.logicalKeyForShardKey("look-here:dsh:session:sess-1:inlineai_memories"), "inlineai_memories");
  assert.equal(adapter.logicalKeyForShardKey("look-here:dsh:workspace:ws-1:inlineai_memories"), "inlineai_memories");
  assert.equal(adapter.logicalKeyForShardKey("other:key"), null);
  assert.equal(adapter.sessionIdFromPageKey("dsh-session:sess-2"), "sess-2");
  assert.equal(adapter.sessionIdFromPageKey("https://example.com/"), null);
  assert.equal(adapter.workspaceIdFromHost("dsh-workspace:ws-2"), "ws-2");
  assert.equal(adapter.workspaceIdFromHost("example.com"), null);
});
