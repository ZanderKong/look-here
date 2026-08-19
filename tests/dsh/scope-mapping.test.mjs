import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const PLATFORM_SOURCE = readFileSync("src/platform/platform.js", "utf8");
const DSH_PLATFORM_SOURCE = readFileSync("src/platform/dsh-platform.js", "utf8");
const ANNOTATIONS_SOURCE = readFileSync("src/shared/annotations.js", "utf8");
const CONSTANTS_SOURCE = readFileSync("src/shared/constants.js", "utf8");

function loadPlatform({ sessionId = "sess-1", workspaceId = "ws-1", noSession = false } = {}) {
  const sandbox = {
    location: { href: "http://127.0.0.1:3080/", origin: "http://127.0.0.1:3080", pathname: "/", search: "", hash: "", hostname: "127.0.0.1" },
    document: { title: "DeepSeek Harness" },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    window: { addEventListener: () => {}, removeEventListener: () => {} },
    console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CONSTANTS_SOURCE, sandbox, { filename: "constants.js" });
  vm.runInContext(ANNOTATIONS_SOURCE, sandbox, { filename: "annotations.js" });
  vm.runInContext(PLATFORM_SOURCE, sandbox, { filename: "platform.js" });
  sandbox.DshSelectionAdapter = {
    currentSessionId: () => (noSession ? null : sessionId),
    currentWorkspaceId: () => (noSession ? null : workspaceId)
  };
  sandbox.DshStorageAdapter = {
    get: () => Promise.resolve({}),
    set: () => Promise.resolve(),
    remove: () => Promise.resolve(),
    onChanged: () => () => {}
  };
  vm.runInContext(DSH_PLATFORM_SOURCE, sandbox, { filename: "dsh-platform.js" });
  return sandbox.InlineAPlatform.current();
}

test("DSH page identity maps to session and workspace", () => {
  const platform = loadPlatform();
  const scope = platform.context.currentScope();
  assert.equal(scope.pageKey, "dsh-session:sess-1");
  assert.equal(scope.pageUrl, "dsh-session:sess-1");
  assert.equal(scope.pageIdentity, "dsh-session:sess-1");
  assert.equal(scope.siteHost, "dsh-workspace:ws-1");

  const doc = platform.context.currentDocument();
  assert.equal(doc.url, "dsh-session:sess-1");
  assert.equal(doc.host, "dsh-workspace:ws-1");
});

test("DSH falls back to page identity when no session is open", () => {
  const platform = loadPlatform({ noSession: true });
  const scope = platform.context.currentScope();
  assert.equal(scope.pageKey, "http://127.0.0.1:3080/");
  assert.equal(scope.pageIdentity, "http://127.0.0.1:3080/");
  assert.equal(scope.siteHost, "127.0.0.1");
});

test("Chrome page identity stays URL-based", () => {
  const CHROME_SOURCE = readFileSync("src/platform/chrome-platform.js", "utf8");
  const sandbox = {
    location: { href: "https://example.com/path?q=1", origin: "https://example.com", pathname: "/path", search: "?q=1", hash: "", hostname: "example.com" },
    document: { title: "Example" },
    chrome: {
      storage: {
        local: {
          get: () => Promise.resolve({}),
          set: () => Promise.resolve(),
          remove: () => Promise.resolve()
        },
        onChanged: { addListener: () => {}, removeListener: () => {} }
      },
      runtime: {
        connect: () => ({ onMessage: { addListener: () => {} }, onDisconnect: { addListener: () => {} }, postMessage: () => {}, disconnect: () => {} }),
        sendMessage: () => Promise.resolve(),
        onMessage: { addListener: () => {}, removeListener: () => {} },
        openOptionsPage: () => Promise.resolve(),
        getURL: (p) => p
      },
      tabs: { create: () => Promise.resolve() }
    },
    console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CONSTANTS_SOURCE, sandbox, { filename: "constants.js" });
  vm.runInContext(ANNOTATIONS_SOURCE, sandbox, { filename: "annotations.js" });
  vm.runInContext(PLATFORM_SOURCE, sandbox, { filename: "platform.js" });
  vm.runInContext(CHROME_SOURCE, sandbox, { filename: "chrome-platform.js" });

  const scope = sandbox.InlineAPlatform.current().context.currentScope();
  assert.equal(scope.pageKey, "https://example.com/path?q=1");
  assert.equal(scope.pageUrl, "https://example.com/path?q=1");
  assert.equal(scope.pageIdentity, "https://example.com/path?q=1");
  assert.equal(scope.siteHost, "example.com");
});

test("scope mapping: page -> session, site -> workspace, all -> global", () => {
  const platform = loadPlatform();
  const scope = platform.context.currentScope();
  assert.ok(scope.pageKey.startsWith("dsh-session:"), "page scope maps to the session");
  assert.ok(scope.siteHost.startsWith("dsh-workspace:"), "site scope maps to the workspace");
  assert.equal(platform.kind, "dsh");
});
