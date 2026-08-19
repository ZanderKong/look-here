import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const CONSTANTS_SOURCE = readFileSync("src/shared/constants.js", "utf8");
const ANNOTATIONS_SOURCE = readFileSync("src/shared/annotations.js", "utf8");
const PLATFORM_SOURCE = readFileSync("src/platform/platform.js", "utf8");
const CHROME_SOURCE = readFileSync("src/platform/chrome-platform.js", "utf8");

function createSandbox() {
  const connected = [];
  const storage = {};
  const messageListeners = new Set();
  const chrome = {
    runtime: {
      connect({ name }) {
        const listeners = { message: [], disconnect: [] };
        const port = {
          name,
          onMessage: { addListener: (fn) => listeners.message.push(fn) },
          onDisconnect: { addListener: (fn) => listeners.disconnect.push(fn) },
          postMessage: (message) => port._out.push(message),
          disconnect: () => listeners.disconnect.forEach((fn) => fn()),
          _out: [],
          emit(message) { listeners.message.forEach((fn) => fn(message)); }
        };
        connected.push(port);
        return port;
      },
      sendMessage: async (message) => ({ ok: true, message }),
      onMessage: {
        addListener: (fn) => { messageListeners.add(fn); },
        removeListener: (fn) => { messageListeners.delete(fn); }
      },
      openOptionsPage: async () => ({ ok: true }),
      getURL: (p) => p
    },
    tabs: { create: async (opts) => ({ url: opts.url }) },
    storage: {
      local: {
        get: async (keys) => {
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.map((key) => [key, storage[key]]));
        },
        set: async (values) => { Object.assign(storage, values); },
        remove: async (keys) => {
          for (const key of (Array.isArray(keys) ? keys : [keys])) delete storage[key];
        }
      },
      onChanged: {
        addListener: () => {},
        removeListener: () => {}
      }
    }
  };
  const sandbox = {
    chrome,
    connected,
    storage,
    messageListeners,
    location: { href: "https://example.com/path?q=1", origin: "https://example.com", pathname: "/path", search: "?q=1", hash: "", hostname: "example.com" },
    document: { title: "Example" },
    console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CONSTANTS_SOURCE, sandbox, { filename: "constants.js" });
  vm.runInContext(ANNOTATIONS_SOURCE, sandbox, { filename: "annotations.js" });
  vm.runInContext(PLATFORM_SOURCE, sandbox, { filename: "platform.js" });
  vm.runInContext(CHROME_SOURCE, sandbox, { filename: "chrome-platform.js" });
  return sandbox;
}

function platformOf(sandbox) {
  return sandbox.InlineAPlatform.current();
}

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 5));
}

test("chrome platform registers with kind chrome", () => {
  const sandbox = createSandbox();
  const platform = platformOf(sandbox);
  assert.equal(platform.kind, "chrome");
  assert.ok(platform.storage.get);
  assert.ok(platform.ai.stream);
  assert.ok(platform.navigation.openOnboarding);
  assert.ok(platform.messaging.onMessage);
  assert.ok(platform.context.currentScope);
});

test("chrome ai.stream mirrors the background port protocol", async () => {
  const sandbox = createSandbox();
  const platform = platformOf(sandbox);
  const events = [];
  const handle = platform.ai.stream({
    requestId: "req-1",
    messages: [{ role: "user", content: "hi" }],
    onChunk: (chunk) => events.push(["chunk", chunk]),
    onDone: () => events.push(["done"]),
    onError: (message) => events.push(["error", message]),
    onDisconnect: () => events.push(["disconnect"])
  });
  const port = sandbox.connected[0];
  assert.ok(port, "stream must open a port");
  assert.equal(port.name, "inlineai-stream");
  assert.equal(port._out[0].type, "INLINEAI_API_CALL");
  assert.equal(port._out[0].requestId, "req-1");
  assert.deepEqual(port._out[0].payload.messages, [{ role: "user", content: "hi" }]);

  port.emit({ type: "INLINEAI_API_CHUNK", requestId: "req-1", chunk: "a" });
  port.emit({ type: "INLINEAI_API_DONE", requestId: "req-1" });
  await settle();
  assert.deepEqual(events, [["chunk", "a"], ["done"]]);
});

test("chrome ai.stream rejects on apiError and disconnects on cancel", async () => {
  const sandbox = createSandbox();
  const platform = platformOf(sandbox);
  const events = [];
  const handle = platform.ai.stream({
    requestId: "req-2",
    messages: [],
    onChunk: () => {},
    onDone: () => {},
    onError: (message) => events.push(message),
    onDisconnect: () => events.push("disconnect")
  });
  handle.cancel();
  await settle();
  assert.deepEqual(events, [], "cancel must be silent");

  const events2 = [];
  platform.ai.stream({
    requestId: "req-3",
    messages: [],
    onChunk: () => {},
    onDone: () => {},
    onError: (message) => events2.push(message),
    onDisconnect: () => events2.push("disconnect")
  });
  const port = sandbox.connected[1];
  port.emit({ type: "INLINEAI_API_ERROR", requestId: "req-3", error: "boom" });
  await settle();
  assert.deepEqual(events2, ["boom"]);
});

test("chrome ai.stream ignores foreign request ids and treats disconnect as error", async () => {
  const sandbox = createSandbox();
  const platform = platformOf(sandbox);
  const events = [];
  platform.ai.stream({
    requestId: "req-4",
    messages: [],
    onChunk: (chunk) => events.push(["chunk", chunk]),
    onDone: () => events.push(["done"]),
    onError: () => events.push(["error"]),
    onDisconnect: () => events.push(["disconnect"])
  });
  const port = sandbox.connected[0];
  port.emit({ type: "INLINEAI_API_CHUNK", requestId: "other", chunk: "noise" });
  await settle();
  assert.deepEqual(events, [], "foreign chunks are dropped");

  port.disconnect();
  await settle();
  assert.deepEqual(events, [["disconnect"]]);
});

test("chrome storage delegates to chrome.storage.local", async () => {
  const sandbox = createSandbox();
  const platform = platformOf(sandbox);
  await platform.storage.set({ inlineai_settings: { language: "zh" } });
  const stored = await platform.storage.get(["inlineai_settings"]);
  assert.deepEqual(JSON.parse(JSON.stringify(stored.inlineai_settings)), { language: "zh" });
  await platform.storage.remove(["inlineai_settings"]);
  const after = await platform.storage.get(["inlineai_settings"]);
  assert.equal(after.inlineai_settings, undefined);
});

test("chrome messaging and navigation wrap the runtime APIs", async () => {
  const sandbox = createSandbox();
  const platform = platformOf(sandbox);
  let received = null;
  platform.messaging.onMessage((message) => { received = message; });
  assert.equal(sandbox.messageListeners.size, 1);

  const sent = await platform.messaging.send({ type: "INLINEAI_OPEN_ONBOARDING" });
  assert.equal(sent.ok, true);
  assert.equal(received, null, "onMessage only listens for inbound messages");

  const opened = await platform.navigation.openOnboarding();
  assert.equal(opened.ok, true);
  const settings = await platform.navigation.openSettings();
  assert.equal(settings.ok, true);
  const tab = await platform.navigation.openHistory();
  assert.match(tab.url, /history\.html$/);
});

test("chrome context reports URL-based identity", () => {
  const sandbox = createSandbox();
  const platform = platformOf(sandbox);
  const doc = platform.context.currentDocument();
  assert.equal(doc.url, "https://example.com/path?q=1");
  assert.equal(doc.host, "example.com");
  const scope = platform.context.currentScope();
  assert.equal(scope.pageKey, "https://example.com/path?q=1");
  assert.equal(scope.pageIdentity, "https://example.com/path?q=1");
});
