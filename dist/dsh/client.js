window.__ModuleLoader__.load({
  id: "look-here",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
(function exposeInlineAiPlatform(global) {
  const PLATFORM_KEY = "__INLINEAI_PLATFORM__";

  function register(platform) {
    if (!platform || typeof platform !== "object") {
      throw new Error("[喏这里] Platform adapter must be an object.");
    }
    if (platform.kind !== "chrome" && platform.kind !== "dsh") {
      throw new Error("[喏这里] Platform adapter must declare kind 'chrome' or 'dsh'.");
    }
    global[PLATFORM_KEY] = platform;
    return platform;
  }

  function current() {
    return global[PLATFORM_KEY] || null;
  }

  function isAvailable() {
    return Boolean(global[PLATFORM_KEY]);
  }

  global.InlineAPlatform = Object.freeze({ register, current, isAvailable, PLATFORM_KEY });
})(globalThis);

(function exposeDshDom(global) {
  global.DshDom = Object.freeze({
    anchorRowSelector: "[data-chat-anchor-key]",
    ignoredSelectionSelector: "textarea, input, select, [contenteditable='true'], [contenteditable='']",
    composerSeatSelector: "[data-composer-seat]",
    composerCandidates: [
      "[data-composer-seat]",
      "[data-composer-card]"
    ]
  });
})(globalThis);

(function exposeDshSelectionAdapter(global) {
  const SELECTOR = "[data-chat-anchor-key]";
  const IGNORED = "textarea, input, select, [contenteditable='true'], [contenteditable='']";
  const CONTEXT_PAD = 64;

  function dshCtx() {
    return global.__LOOK_HERE_DSH_CONTEXT__ || null;
  }

  function currentSessionId() {
    try {
      const ctx = dshCtx();
      const sessions = ctx?.get?.("sessions");
      if (!sessions?.list) return null;
      return sessions.list.getSnapshot().current || null;
    } catch (_) {
      return null;
    }
  }

  function currentWorkspaceId() {
    try {
      const ctx = dshCtx();
      const workspaces = ctx?.get?.("workspaces");
      if (!workspaces?.list) return null;
      return workspaces.list.getSnapshot().recentWorkspaceId || null;
    } catch (_) {
      return null;
    }
  }

  function textOffset(root, boundaryNode, boundaryOffset) {
    const range = document.createRange();
    range.selectNodeContents(root);
    try {
      range.setEnd(boundaryNode, boundaryOffset);
      return range.toString().length;
    } catch (_) {
      return -1;
    }
  }

  function textNodesOf(root) {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (parent?.closest?.("script,style,noscript,textarea,input,[contenteditable='true']")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }

  function rangeFromOffsets(root, start, end) {
    let cursor = 0;
    let startNode = null;
    let endNode = null;
    let startOffset = 0;
    let endOffset = 0;
    for (const node of textNodesOf(root)) {
      const next = cursor + node.nodeValue.length;
      if (!startNode && start >= cursor && start <= next) {
        startNode = node;
        startOffset = Math.max(0, start - cursor);
      }
      if (end >= cursor && end <= next) {
        endNode = node;
        endOffset = Math.max(0, end - cursor);
        break;
      }
      cursor = next;
    }
    if (!startNode || !endNode) return null;
    const range = document.createRange();
    range.setStart(startNode, Math.min(startOffset, startNode.nodeValue.length));
    range.setEnd(endNode, Math.min(endOffset, endNode.nodeValue.length));
    return range;
  }

  function comparable(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function findRow(anchorKey) {
    if (!anchorKey) return null;
    try {
      return document.querySelector(`${SELECTOR}[data-chat-anchor-key="${CSS.escape(anchorKey)}"]`);
    } catch (_) {
      return null;
    }
  }

  function resolveSelection(state) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    const anchor = range.commonAncestorContainer;
    const element = anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement;
    if (!element || element.closest?.(IGNORED)) return null;
    const row = element.closest?.(SELECTOR);
    if (!row) return null;
    const anchorKey = row.getAttribute("data-chat-anchor-key") || "";
    if (!anchorKey) return null;
    const containerText = row.textContent || "";
    const startOffset = textOffset(row, range.startContainer, range.startOffset);
    const endOffset = textOffset(row, range.endContainer, range.endOffset);
    if (startOffset < 0 || endOffset < 0 || endOffset < startOffset) return null;
    return {
      dsh: {
        sessionId: currentSessionId(),
        workspaceId: currentWorkspaceId(),
        anchorKey,
        selectedText: state.term,
        containerText,
        startOffset,
        endOffset,
        prefix: containerText.slice(Math.max(0, startOffset - CONTEXT_PAD), startOffset),
        suffix: containerText.slice(endOffset, endOffset + CONTEXT_PAD)
      }
    };
  }

  function findOccurrence(root, term, prefix, suffix, startOffset) {
    const text = root.textContent || "";
    if (!term || text.indexOf(term) < 0) return null;
    const candidates = [];
    let from = 0;
    while (candidates.length < 60) {
      const at = text.indexOf(term, from);
      if (at < 0) break;
      const before = text.slice(Math.max(0, at - (prefix?.length || 0)), at);
      const after = text.slice(at + term.length, at + term.length + (suffix?.length || 0));
      const score = (prefix && before === prefix ? 2 : 0) + (suffix && after === suffix ? 1 : 0);
      candidates.push({ at, score });
      from = at + term.length;
    }
    if (!candidates.length) return null;
    candidates.sort((left, right) => right.score - left.score || Math.abs(left.at - (startOffset ?? 0)) - Math.abs(right.at - (startOffset ?? 0)));
    return rangeFromOffsets(root, candidates[0].at, candidates[0].at + term.length);
  }

  function resolveAnchor(state) {
    const meta = state?.dsh;
    if (!meta?.anchorKey) return null;
    const row = findRow(meta.anchorKey);
    if (!row) return null;
    const term = meta.selectedText || state?.term || "";
    if (Number.isFinite(meta.startOffset) && Number.isFinite(meta.endOffset)) {
      const range = rangeFromOffsets(row, meta.startOffset, meta.endOffset);
      if (range && comparable(range.toString()) === comparable(term)) return range;
    }
    const fallback = findOccurrence(row, term, meta.prefix, meta.suffix, meta.startOffset);
    if (fallback && comparable(fallback.toString()) === comparable(term)) return fallback;
    return null;
  }

  global.DshSelectionAdapter = Object.freeze({
    resolveSelection,
    resolveAnchor,
    currentSessionId,
    currentWorkspaceId,
    findRow
  });
})(globalThis);

(function exposeQuickExplainClient(global) {
  const POLL_MS = 75;

  function rpcChannel() {
    try {
      const ctx = global.__LOOK_HERE_DSH_CONTEXT__;
      const connection = ctx?.get?.("connection");
      return connection?.rpc || null;
    } catch (_) {
      return null;
    }
  }

  function currentSessionId() {
    try {
      const ctx = global.__LOOK_HERE_DSH_CONTEXT__;
      const sessions = ctx?.get?.("sessions");
      if (!sessions?.list) return null;
      return sessions.list.getSnapshot().current || null;
    } catch (_) {
      return null;
    }
  }

  function effectiveLanguage() {
    try {
      const C = global.InlineAIConstants;
      const raw = localStorage.getItem("look-here:dsh:" + C.STORAGE_KEYS.settings);
      const settings = raw ? JSON.parse(raw) : null;
      return C.getEffectiveLanguage(settings || {});
    } catch (_) {
      return "zh";
    }
  }

  function errorMessageFor(result) {
    const code = result?.error?.code || "";
    if (code === "model-unavailable") {
      return effectiveLanguage() === "en"
        ? "The current DeepSeek Harness session has no model selected."
        : "当前 DeepSeek Harness 会话尚未选择可用模型。";
    }
    if (code === "cancelled") {
      return effectiveLanguage() === "en" ? "Request cancelled." : "请求已取消。";
    }
    return result?.error?.message || "Quick Explain failed";
  }

  function call(endpoint, payload) {
    const channel = rpcChannel();
    if (!channel) {
      return Promise.resolve({ ok: false, error: { code: "internal", message: "connection rpc unavailable", details: {} } });
    }
    return Promise.resolve(channel.call("/look-here", endpoint, payload)).catch((error) => ({
      ok: false,
      error: { code: "internal", message: String(error?.message || error), details: {} }
    }));
  }

  function stream({ requestId, messages, onChunk, onDone, onError }) {
    let finished = false;
    let pollTimer = null;
    let cancelled = false;
    let pollCursor = 0;
    const sessionId = currentSessionId();

    const stopPolling = () => {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const finish = (callback, value) => {
      if (finished) return;
      finished = true;
      stopPolling();
      callback(value);
    };

    const handle = {
      cancel() {
        if (finished) return;
        cancelled = true;
        finish(() => {}, undefined);
        call("quick/cancel", { requestId });
      }
    };

    call("quick/start", { requestId, sessionId, messages }).then((result) => {
      if (cancelled || finished) return;
      if (!result.ok) {
        finish(onError, errorMessageFor(result));
        return;
      }
      const tick = () => {
        if (finished) return;
        call("quick/poll", { requestId, cursor: pollCursor }).then((pollResult) => {
          if (finished || !pollResult.ok) {
            finish(onError, errorMessageFor(pollResult));
            return;
          }
          const value = pollResult.value || {};
          for (const chunk of value.chunks || []) {
            if (finished) break;
            onChunk?.(chunk);
          }
          if (Number.isFinite(value.cursor)) {
            pollCursor = value.cursor;
          }
          if (value.status === "done") {
            finish(onDone, undefined);
            return;
          }
          if (value.status === "error") {
            finish(onError, errorMessageFor({ error: value.error }));
            return;
          }
          if (value.status === "missing") {
            finish(onError, errorMessageFor({ error: { code: "internal", message: "request expired" } }));
            return;
          }
          if (value.status === "cancelled") {
            finish(() => {}, undefined);
            return;
          }
          pollTimer = setTimeout(tick, POLL_MS);
        });
      };
      pollTimer = setTimeout(tick, POLL_MS);
    });

    return handle;
  }

  global.QuickExplainClient = Object.freeze({
    stream,
    call,
    currentSessionId,
    effectiveLanguage,
    errorMessageFor,
    POLL_MS
  });
})(globalThis);

(function exposeDshComposerAdapter(global) {
  function seatElement() {
    const dom = global.DshDom;
    if (!dom) return null;
    return document.querySelector(dom.composerSeatSelector);
  }

  function hitTest(x, y) {
    const seat = seatElement();
    if (!seat) return null;
    const rect = seat.getBoundingClientRect();
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
    return {
      root: seat,
      rect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height
      },
      adapterId: "dsh-input-machine"
    };
  }

  function inputForCurrentSession() {
    const ctx = global.__LOOK_HERE_DSH_CONTEXT__;
    const conversation = ctx?.get?.("conversation");
    const sessions = ctx?.get?.("sessions");
    if (!conversation?.input || !sessions?.binding) return null;
    const adapter = global.DshSelectionAdapter;
    const sessionId = adapter?.currentSessionId?.() || null;
    if (!sessionId) return null;
    const binding = sessions.binding(sessionId);
    if (!binding) return null;
    try {
      return conversation.input.for(binding.ctx);
    } catch (_) {
      return null;
    }
  }

  async function insertText(text) {
    try {
      const input = inputForCurrentSession();
      if (!input) {
        return { ok: false, adapterId: "dsh-input-machine" };
      }
      const snapshot = input.state.getSnapshot();
      const base = String(snapshot.draft || "").replace(/[\s\u00A0]+$/, "");
      const next = base === "" ? text : `${base}\n\n${text}`;
      input.setDraft(next);
      return { ok: true, adapterId: "dsh-input-machine" };
    } catch (_) {
      return { ok: false, adapterId: "dsh-input-machine" };
    }
  }

  global.DshComposerAdapter = Object.freeze({ hitTest, insertText });
})(globalThis);

(function exposeDshStorageAdapter(global) {
  const KEY_PREFIX = "look-here:dsh:";

  function currentSessionId() {
    return global.DshSelectionAdapter?.currentSessionId?.() || null;
  }

  function currentWorkspaceId() {
    return global.DshSelectionAdapter?.currentWorkspaceId?.() || null;
  }

  function globalPrefix() {
    return `${KEY_PREFIX}global`;
  }

  function sessionPrefix(sessionId) {
    return sessionId ? `${KEY_PREFIX}session:${sessionId}` : null;
  }

  function workspacePrefix(workspaceId) {
    return workspaceId ? `${KEY_PREFIX}workspace:${workspaceId}` : null;
  }

  function sessionIdFromPageKey(pageKey) {
    const match = /^dsh-session:(.+)$/.exec(String(pageKey || ""));
    return match ? match[1] : null;
  }

  function workspaceIdFromHost(host) {
    const match = /^dsh-workspace:(.+)$/.exec(String(host || ""));
    return match ? match[1] : null;
  }

  function safeParse(value) {
    if (value === null || value === undefined) return null;
    try {
      return JSON.parse(value);
    } catch (_) {
      return null;
    }
  }

  function readShard(prefix, logicalKey) {
    if (!prefix) return null;
    return safeParse(localStorage.getItem(`${prefix}:${logicalKey}`));
  }

  function writeShard(prefix, logicalKey, value) {
    if (!prefix) return;
    if (value === undefined) {
      localStorage.removeItem(`${prefix}:${logicalKey}`);
    } else {
      localStorage.setItem(`${prefix}:${logicalKey}`, JSON.stringify(value));
    }
  }

  function shardsFor(logicalKey) {
    return [
      globalPrefix(),
      workspacePrefix(currentWorkspaceId()),
      sessionPrefix(currentSessionId())
    ].filter(Boolean).map((prefix) => `${prefix}:${logicalKey}`);
  }

  function mergeShards(logicalKey) {
    const result = {};
    for (const shardKey of shardsFor(logicalKey)) {
      const value = safeParse(localStorage.getItem(shardKey));
      if (value && typeof value === "object" && !Array.isArray(value)) {
        Object.assign(result, value);
      } else if (value !== null && value !== undefined) {
        return value;
      }
    }
    return result;
  }

  function splitMemories(memories) {
    const global = {};
    const perSession = new Map();
    const perWorkspace = new Map();
    for (const [id, memory] of Object.entries(memories || {})) {
      const scope = memory?.scope;
      if (scope === "page") {
        const sessionId = sessionIdFromPageKey(memory?.pageUrl);
        const bucket = sessionId ? perSession : null;
        if (bucket) {
          if (!bucket.has(sessionId)) bucket.set(sessionId, {});
          bucket.get(sessionId)[id] = memory;
          continue;
        }
      } else if (scope === "site") {
        const workspaceId = workspaceIdFromHost(memory?.siteHost);
        if (workspaceId) {
          if (!perWorkspace.has(workspaceId)) perWorkspace.set(workspaceId, {});
          perWorkspace.get(workspaceId)[id] = memory;
          continue;
        }
      }
      global[id] = memory;
    }
    return { global, perSession, perWorkspace };
  }

  function splitBatches(batches) {
    const global = {};
    const perSession = new Map();
    for (const [id, batch] of Object.entries(batches || {})) {
      const sessionId = sessionIdFromPageKey(batch?.pageKey);
      if (sessionId) {
        if (!perSession.has(sessionId)) perSession.set(sessionId, {});
        perSession.get(sessionId)[id] = batch;
      } else {
        global[id] = batch;
      }
    }
    return { global, perSession };
  }

  function splitActiveBatches(activeBatches) {
    const global = {};
    const perSession = new Map();
    for (const [pageKey, batchId] of Object.entries(activeBatches || {})) {
      const sessionId = sessionIdFromPageKey(pageKey);
      if (sessionId) {
        if (!perSession.has(sessionId)) perSession.set(sessionId, {});
        perSession.get(sessionId)[pageKey] = batchId;
      } else {
        global[pageKey] = batchId;
      }
    }
    return { global, perSession };
  }

  function logicalKeyForShardKey(shardKey) {
    if (!shardKey.startsWith(KEY_PREFIX)) return null;
    const rest = shardKey.slice(KEY_PREFIX.length);
    const parts = rest.split(":");
    if (parts.length < 2) return null;
    const kind = parts[0];
    if (kind === "global") return parts.slice(1).join(":");
    if ((kind === "session" || kind === "workspace") && parts.length >= 3) {
      return parts.slice(2).join(":");
    }
    return null;
  }

  function get(keys) {
    const list = Array.isArray(keys) ? keys : [keys];
    const result = {};
    for (const key of list) {
      result[key] = mergeShards(key);
    }
    return Promise.resolve(result);
  }

  function notifyLocal(logicalKey) {
    try {
      window.dispatchEvent(new CustomEvent("look-here-storage-local", { detail: { key: logicalKey } }));
    } catch (_) {
      // Event dispatch is best-effort sync.
    }
  }

  function set(values) {
    const keys = Object.keys(values || {});
    for (const [key, value] of Object.entries(values || {})) {
      if (key === global.InlineAIConstants?.STORAGE_KEYS?.memories) {
        const split = splitMemories(value);
        writeShard(globalPrefix(), key, split.global);
        for (const [sessionId, shard] of split.perSession) {
          writeShard(sessionPrefix(sessionId), key, shard);
        }
        for (const [workspaceId, shard] of split.perWorkspace) {
          writeShard(workspacePrefix(workspaceId), key, shard);
        }
        continue;
      }
      if (key === global.InlineAIConstants?.STORAGE_KEYS?.annotationBatches) {
        const split = splitBatches(value);
        writeShard(globalPrefix(), key, split.global);
        for (const [sessionId, shard] of split.perSession) {
          writeShard(sessionPrefix(sessionId), key, shard);
        }
        continue;
      }
      if (key === global.InlineAIConstants?.STORAGE_KEYS?.activeAnnotationBatches) {
        const split = splitActiveBatches(value);
        writeShard(globalPrefix(), key, split.global);
        for (const [sessionId, shard] of split.perSession) {
          writeShard(sessionPrefix(sessionId), key, shard);
        }
        continue;
      }
      writeShard(globalPrefix(), key, value);
    }
    for (const key of keys) {
      notifyLocal(key);
    }
    return Promise.resolve();
  }

  function remove(keys) {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const key of list) {
      for (const shardKey of shardsFor(key)) {
        localStorage.removeItem(shardKey);
      }
    }
    return Promise.resolve();
  }

  function onChanged(listener) {
    const handler = (event) => {
      if (!event.key || !event.key.startsWith(KEY_PREFIX)) return;
      const logicalKey = logicalKeyForShardKey(event.key);
      if (!logicalKey) return;
      if (!shardsFor(logicalKey).includes(event.key)) return;
      listener({ [logicalKey]: { newValue: mergeShards(logicalKey) } }, "local");
    };
    const localHandler = (event) => {
      const logicalKey = event?.detail?.key;
      if (!logicalKey) return;
      listener({ [logicalKey]: { newValue: mergeShards(logicalKey) } }, "local");
    };
    window.addEventListener("storage", handler);
    window.addEventListener("look-here-storage-local", localHandler);
    return () => {
      window.removeEventListener("storage", handler);
      window.removeEventListener("look-here-storage-local", localHandler);
    };
  }

  global.DshStorageAdapter = Object.freeze({
    get,
    set,
    remove,
    onChanged,
    shardsFor,
    logicalKeyForShardKey,
    sessionIdFromPageKey,
    workspaceIdFromHost,
    KEY_PREFIX
  });
})(globalThis);

(function exposeInlineAiDshPlatform(global) {
  const platformRegistry = global.InlineAPlatform;
  if (!platformRegistry) {
    console.warn("[喏这里] InlineAPlatform registry missing; DSH platform adapter skipped.");
    return;
  }

  const streamHandles = new Map();

  function storageAdapter() {
    return global.DshStorageAdapter;
  }

  function storageGet(keys) {
    const adapter = storageAdapter();
    if (!adapter) return Promise.resolve({});
    return adapter.get(keys);
  }

  function storageSet(values) {
    const adapter = storageAdapter();
    if (!adapter) return Promise.resolve();
    return adapter.set(values);
  }

  function storageRemove(keys) {
    const adapter = storageAdapter();
    if (!adapter) return Promise.resolve();
    return adapter.remove(keys);
  }

  function storageOnChanged(listener) {
    const adapter = storageAdapter();
    if (!adapter) return () => {};
    return adapter.onChanged(listener);
  }

  function aiStream({ requestId, messages, onChunk, onDone, onError, onDisconnect }) {
    const client = global.QuickExplainClient;
    if (!client) {
      throw new Error("[喏这里] QuickExplainClient missing.");
    }
    streamHandles.set(requestId, null);
    const handle = client.stream({ requestId, messages, onChunk, onDone, onError });
    streamHandles.set(requestId, handle);
    return handle;
  }

  function aiCancel(requestId) {
    const handle = streamHandles.get(requestId);
    if (handle) {
      handle.cancel();
    }
    streamHandles.delete(requestId);
  }

  function currentDocument() {
    const sessionId = (global.DshSelectionAdapter?.currentSessionId?.()) || null;
    const workspaceId = (global.DshSelectionAdapter?.currentWorkspaceId?.()) || null;
    return {
      url: sessionId ? `dsh-session:${sessionId}` : location.href,
      title: document.title,
      host: workspaceId ? `dsh-workspace:${workspaceId}` : location.hostname
    };
  }

  function currentScope() {
    const doc = currentDocument();
    const A = global.InlineAIAnnotations;
    const pageKey = doc.url.startsWith("dsh-session:")
      ? doc.url
      : (A ? A.pageKeyFor(location) : "");
    return {
      pageKey,
      pageUrl: doc.url,
      pageTitle: doc.title,
      siteHost: doc.host,
      pageIdentity: pageKey
    };
  }

  function resolveSelection(selectionState) {
    const adapter = global.DshSelectionAdapter;
    if (!adapter) return null;
    return adapter.resolveSelection(selectionState);
  }

  function resolveAnchor(selectionState) {
    const adapter = global.DshSelectionAdapter;
    if (!adapter) return null;
    return adapter.resolveAnchor(selectionState);
  }

  function composerHitTest(x, y) {
    const adapter = global.DshComposerAdapter;
    if (!adapter) return null;
    return adapter.hitTest(x, y);
  }

  function composerInsertText(text) {
    const adapter = global.DshComposerAdapter;
    if (!adapter) return Promise.resolve({ ok: false, adapterId: "dsh-input-machine" });
    return adapter.insertText(text);
  }

  function openSettings() {
    return Promise.resolve();
  }

  function openHistory() {
    return Promise.resolve();
  }

  function openOnboarding() {
    return Promise.resolve();
  }

  function messagingSend(message) {
    return Promise.resolve();
  }

  function messagingOnMessage(listener) {
    return () => {};
  }

  platformRegistry.register(Object.freeze({
    kind: "dsh",
    storage: Object.freeze({
      get: storageGet,
      set: storageSet,
      remove: storageRemove,
      onChanged: storageOnChanged
    }),
    ai: Object.freeze({
      stream: aiStream,
      cancel: aiCancel
    }),
    context: Object.freeze({
      currentScope,
      currentDocument,
      resolveSelection,
      resolveAnchor
    }),
    composer: Object.freeze({
      hitTest: composerHitTest,
      insertText: composerInsertText
    }),
    navigation: Object.freeze({
      openSettings,
      openHistory,
      openOnboarding
    }),
    messaging: Object.freeze({
      send: messagingSend,
      onMessage: messagingOnMessage
    })
  }));
})(globalThis);

(function exposeInlineAIConstants(global) {
  const STORAGE_KEYS = {
    settings: "inlineai_settings",
    terms: "inlineai_terms",
    answers: "inlineai_answers",
    memories: "inlineai_memories",
    annotationBatches: "inlineai_annotation_batches",
    activeAnnotationBatches: "inlineai_active_annotation_batches",
    onboardingCompleted: "inlineai_onboarding_completed",
    onboardingVersion: "inlineai_onboarding_version",
    onboardingLastStep: "inlineai_onboarding_last_step",
    schemaVersion: "inlineai_schema_version"
  };

  const CURRENT_SCHEMA_VERSION = 4;

  const MESSAGE_TYPES = {
    apiCall: "INLINEAI_API_CALL",
    apiChunk: "INLINEAI_API_CHUNK",
    apiDone: "INLINEAI_API_DONE",
    apiError: "INLINEAI_API_ERROR",
    testApi: "INLINEAI_TEST_API",
    listModels: "INLINEAI_LIST_MODELS",
    showReady: "INLINEAI_SHOW_READY",
    openMemory: "INLINEAI_OPEN_MEMORY",
    openOnboarding: "INLINEAI_OPEN_ONBOARDING"
  };

  const LANGUAGES = {
    auto: { id: "auto", labelKey: "language.auto" },
    zh: { id: "zh", labelKey: "language.zh" },
    en: { id: "en", labelKey: "language.en" }
  };

  const DEFAULT_PROMPTS = {
    zh: "联系上下文{{term}} ，请用简洁中文解释这个概念。如果在该文中单独定义了该词，则回答。",
    en: "Use the surrounding context around {{term}} to briefly explain this concept in English. If the article defines the term explicitly, use that definition."
  };

  const LEGACY_DEFAULT_PROMPTS = [
    "联系上下文，请用简洁中文解释这个概念。",
    "请用简洁中文解释这个概念，并给出 1-2 个例子。",
    "请用简洁中文解释“{{term}}”。优先结合页面上下文说明它在当前文章里的意思；如果上下文足够，给一个和当前文章直接相关的短例子；如果上下文不足，请明确说不足，不要硬举当前文章例子。"
  ];

  const TRANSLATIONS = {
    zh: {
      "app.name": "喏这里",
      "app.dialogLabel": "喏这里",
      "app.settingsTitle": "喏这里 设置",
      "app.historyTitle": "喏这里 历史解释",
      "app.onboardingTitle": "喏这里 快速教程",
      "app.subtitle": "记忆式阅读助手",
      "language.auto": "自动",
      "language.zh": "中文",
      "language.en": "English",
      "provider.volcengine": "火山方舟",
      "provider.zhipu": "智谱 GLM",
      "provider.siliconflow": "硅基流动",
      "provider.ollama": "本地 Ollama",
      "provider.lmstudio": "本地 LM Studio",
      "provider.custom": "自定义 OpenAI-compatible",
      "color.green": "绿",
      "color.orange": "橙",
      "color.blue": "蓝",
      "color.gray": "灰",
      "color.pink": "粉",
      "saveScope.page": "当前页面",
      "saveScope.site": "当前域名家族",
      "saveScope.all": "所有页面",
      "reminder.none": "无提示，仅选中同词时提示",
      "reminder.hoverWeak": "鼠标移上去后弱提示",
      "reminder.alwaysWeak": "始终弱提示",
      "reminder.hoverStrong": "鼠标移上去后明显提示",
      "reminder.alwaysStrong": "始终明显提示",
      "popup.currentPage": "当前页面",
      "popup.loading": "读取状态中...",
      "popup.refresh": "注入插件 / 刷新",
      "popup.hideReminders": "隐藏提醒",
      "popup.showReminders": "显示提醒",
      "popup.reminderVisibility": "历史提醒",
      "popup.remindersVisible": "显示中",
      "popup.remindersHidden": "已隐藏",
      "popup.reminderToggleAria": "切换历史提醒显示状态",
      "popup.settings": "设置",
      "popup.history": "历史记录",
      "popup.actionPriority": "圆点操作",
      "popup.explanationFirst": "解释优先",
      "popup.annotationFirst": "批注优先",
      "popup.actionPriorityAria": "圆点操作优先级",
      "popup.themeColor": "主题色",
      "popup.themeColorAria": "快速选择主题色",
      "popup.nonWebPage": "非网页页面",
      "popup.memoryCount": "{memories} 条记忆 / {cards} 张卡片",
      "popup.annotationCount": "{history} 个历史批注批次 / {active} 条暂存批注",
      "popup.apiConfigured": "API 已配置",
      "popup.apiMissing": "API 未配置",
      "popup.internalPage": "浏览器内部页不可注入。普通网页会自动启用。",
      "popup.ready": "普通网页已自动启用。临时解释默认不保存。",
      "popup.refreshed": "喏这里已刷新。",
      "popup.pageReloaded": "页面已刷新，插件会自动注入。",
      "popup.selectColor": "选择{color}色",
      "options.statusReady": "已生效",
      "options.localSettings": "本地设置",
      "options.navigation": "设置导航",
      "options.settingsHeading": "设置",
      "options.settingsDescription": "管理模型、提问方式和本地记录。",
      "options.navConnection": "连接与模型",
      "options.navQuestion": "提问方式",
      "options.navMemory": "记忆与提醒",
      "options.navTheme": "外观",
      "options.navHelp": "帮助",
      "options.navData": "本地数据",
      "options.localOnlyNote": "「喏这里」<br>所有设置仅保存在当前浏览器。",
      "options.connectionDescription": "连接模型服务、选择要使用的模型。",
      "options.questionDescription": "定义划线后，轻点和长按的操作方式。",
      "options.memoryDescription": "控制历史记录的保存范围与提醒。",
      "options.appearanceDescription": "选择圆点和回答界面的主题色。",
      "options.helpDescription": "重新查看使用说明与快捷操作。",
      "options.dataDescription": "查看或清理保存在此浏览器中的记录。",
      "options.explanationHistoryTitle": "解释记录",
      "options.explanationHistoryDescription": "浏览或清空已保存的历史解释。",
      "options.annotationHistoryTitle": "批注记录",
      "options.annotationHistoryDescription": "浏览或清空已保存的历史批注。",
      "options.api": "API",
      "options.modelProvider": "模型提供商",
      "options.saveSettings": "保存设置",
      "options.refreshModels": "刷新模型列表",
      "options.testConnection": "测试连接",
      "options.apiHint": "拉不到模型列表时，仍可直接手动填写 OpenAI-compatible 模型名。本地 Ollama/LM Studio 可以留空 API Key。",
      "options.privacyNotice": "隐私提示：点击解释会把选中文本、问题和现有页面上下文发送到你配置的模型服务。API Key、历史解释和批注保存在浏览器本地；请不要选择敏感内容，并遵守该服务的隐私政策。",
      "options.question": "提问",
      "options.language": "语言",
      "options.defaultPrompt": "默认 Prompt",
      "options.promptHint": "默认 Prompt 会随语言自动切换；<code>{{term}}</code> 代表划线内容。",
      "options.includeContext": "划线提问时附带选区前后上下文",
      "options.actionPriority": "圆点操作优先级",
      "options.explanationFirst": "解释优先",
      "options.explanationFirstHint": "点击直接解释选中文字；长按打开自定义提问或批注。",
      "options.annotationFirst": "批注优先",
      "options.annotationFirstHint": "点击打开自定义提问或批注；长按直接解释选中文字。",
      "options.memoryRules": "记忆规则",
      "options.defaultSaveScope": "默认保存范围",
      "options.hideReminders": "临时隐藏历史悬浮提醒",
      "options.theme": "主题色",
      "options.themeHint": "主题色会同步到圆点、输入框、回答框和工具栏弹窗。",
      "options.historyData": "历史数据",
      "options.clearMemories": "清空历史解释",
      "options.openExplanationHistory": "查看历史解释",
      "options.openAnnotationHistory": "查看历史批注",
      "options.clearAnnotations": "清空历史批注",
      "options.annotationCount": "已保存 {history} 个批注批次，暂存 {active} 条批注。",
      "options.clearAnnotationsConfirm": "确定清空 {count} 个历史批注批次？这个操作不可撤销。",
      "options.annotationsCleared": "已清空所有历史批注。",
      "options.help": "帮助",
      "options.reopenOnboarding": "重新查看快速教程",
      "options.memoryInitial": "已保存 0 条记忆。",
      "options.loadFailed": "加载失败：{message}",
      "options.testingApi": "正在测试 API...",
      "options.connected": "连接成功。",
      "options.connectionFailed": "连接失败。",
      "options.providerAppliedRefresh": "已套用厂商预设，可刷新模型列表。",
      "options.providerAppliedManual": "已套用厂商预设，可手动填写模型名。",
      "options.modelListUnsupported": "这个厂商暂不支持自动拉取模型列表，请手动填写模型名。",
      "options.refreshingModels": "正在刷新模型列表...",
      "options.refreshFailed": "刷新失败，可手动填写模型名。",
      "options.modelsLoaded": "已读取 {count} 个模型，可在 Model 中选择或手动输入。",
      "options.noMemories": "当前没有历史记忆。",
      "options.clearConfirm": "确定清空 {count} 条历史记忆？这个操作不可撤销。",
      "options.memoriesCleared": "已清空所有历史记忆。",
      "options.memoryCount": "已保存 {memories} 条记忆，{cards} 张回答卡。",
      "history.heading": "全部历史解释",
      "history.title": "历史记录",
      "history.tabExplanations": "历史解释",
      "history.tabAnnotations": "历史批注",
      "history.annotationHeading": "历史批注",
      "history.annotationSearchPlaceholder": "页面标题、地址、原文、批注",
      "history.annotationSummary": "共 {batches} 个批注批次，{items} 条批注。",
      "history.annotationEmpty": "没有匹配的历史批注。暂存和已处理批次都会保存在浏览器本地。",
      "history.annotationStatusInjected": "已放入输入框",
      "history.annotationStatusCopied": "已复制",
      "history.annotationStatusPendingPaste": "已复制，等待粘贴",
      "history.annotationStatusPasted": "已粘贴",
      "history.annotationStatusCollecting": "暂存中",
      "history.annotationStatusInjecting": "正在放入",
      "history.annotationDeleteConfirm": "删除这个批注批次？",
      "history.openOptions": "设置",
      "history.toolbarLabel": "历史筛选",
      "history.search": "搜索",
      "history.searchPlaceholder": "保存词、回答内容、网站",
      "history.filter": "筛选",
      "history.filterAll": "全部",
      "history.filterCurrentPage": "仅当前页面",
      "history.filterCurrentSite": "当前网站",
      "history.filterGlobal": "全部网页",
      "history.loading": "读取历史中...",
      "history.loadFailed": "读取失败：{message}",
      "history.summary": "共 {terms} 个保存词，{answers} 条回答。",
      "history.empty": "没有匹配的历史解释。临时解释不会出现在这里，点击回答卡片里的“保存”后才会进入历史。",
      "history.noSummary": "暂无回答摘要。",
      "history.unknownSite": "未知网站",
      "history.linkedLocations": "关联位置 {count}",
      "history.answerCount": "共 {count} 条回答",
      "history.copy": "复制",
      "history.openSource": "打开原文",
      "history.collapse": "收起",
      "history.expand": "展开",
      "history.more": "更多",
      "history.delete": "删除",
      "history.excerptAnswer": "节选回答",
      "history.fullAnswer": "完整回答",
      "history.noAnswer": "暂无回答。",
      "history.followup": "追问",
      "history.deleteConfirm": "删除“{term}”的所有历史回答？",
      "history.copied": "已复制。",
      "history.term": "词语：{term}",
      "history.source": "来源：{source}",
      "history.followupLabel": "追问：{query}",
      "history.answerLabel": "回答：{answer}",
      "history.unknownTime": "未知时间",
      "content.waiting": "正在等待回答...",
      "content.bubbleExplanationFirstTitle": "点击解释，长按自定义提问或批注",
      "content.bubbleAnnotationFirstTitle": "点击自定义提问或批注，长按解释",
      "content.historyHintTitle": "查看已保存解释",
      "content.readyToastExplanationFirst": "喏这里已刷新。划线后点击圆点解释，长按自定义提问或批注。",
      "content.readyToastAnnotationFirst": "喏这里已刷新。划线后点击圆点自定义提问或批注，长按解释。",
      "content.savedRecordCount": "存有 {count} 条记录",
      "content.customQuestionAria": "自定义问题",
      "content.askPlaceholder": "问点什么...",
      "content.send": "发送",
      "content.sendQuestion": "发送问题",
      "content.sendFollowup": "继续追问",
      "content.annotation": "批注",
      "content.saveAnnotation": "保存这条批注",
      "content.annotationSaved": "已暂存 {count} 条批注。拖入输入框发给 AI，点击此处调整批注。",
      "content.annotationBasketAria": "批注篮，共 {count} 条批注。拖入输入框发给 AI，点击此处调整批注。",
      "content.annotationBasketLabelOne": " 条批注",
      "content.annotationBasketLabelMany": " 条批注",
      "content.annotationPanelTitle": "暂存批注 · {count}",
      "content.annotationEdit": "编辑",
      "content.annotationDelete": "删除",
      "content.annotationCopyAll": "复制全部",
      "content.annotationDrop": "松开放入 {count} 条批注",
      "content.annotationInserted": "已放入输入框",
      "content.annotationCopied": "已复制",
      "content.annotationPasteHere": "已复制，粘贴到这里。",
      "content.annotationPasteToAi": "批注已复制，请粘贴到 AI 输入框。",
      "content.annotationFallbackCopied": "自动注入失败，已复制，直接粘贴就好啦。",
      "content.annotationFallbackFailed": "自动注入和复制都失败了，请点击批注篮手动复制。",
      "content.annotationPasteComplete": "匹配的批注已粘贴完成。",
      "content.annotationHistoryHint": "可以在设置页查看历史批注。",
      "content.annotationNeedNote": "请先填写批注意见。",
      "content.annotationTooLong": "批注内容过长，请删减后再发送",
      "content.annotationLimit": "本次批注已达到 50 条，请先发送或整理。",
      "content.annotationSelectionTooLong": "选中的原文过长，最多 2000 个字符。",
      "content.annotationAnchorMissing": "原文位置已变化",
      "content.annotationCopyFailed": "复制失败，请检查浏览器权限后重试。",
      "content.annotationChangedAfterCopy": "批注已更新，请重新复制或拖动。",
      "onboarding.skip": "跳过教程",
      "onboarding.back": "上一步",
      "onboarding.next": "下一步",
      "onboarding.start": "开始使用",
      "onboarding.progress": "第 {current} 步，共 {total} 步",
      "onboarding.welcomeTitle": "欢迎使用「喏这里」",
      "onboarding.welcomeBody": "划选网页中的文字即可快速解释、继续追问、保存回答，并把多处意见整理成批注。",
      "onboarding.modelTitle": "连接你的模型服务",
      "onboarding.modelBody": "选择服务商并填写连接信息。API Key 保存在浏览器本地；点击解释时，选中文本、问题和现有页面上下文会发送到你配置的模型服务。请勿选择敏感内容，并遵守该服务的隐私政策。",
      "onboarding.selectionTitle": "划线，使用圆点",
      "onboarding.selectionBody": "默认点击圆点立即解释，长按打开自定义提问或批注；可在弹窗或设置页切换为批注优先。插件会结合可用的页面上下文。",
      "onboarding.customTitle": "自定义提问或批注",
      "onboarding.customBody": "输入框既可向 AI 提问，也可暂存批注。得到回答后，可在下方继续追问。",
      "onboarding.saveTitle": "需要时再保存",
      "onboarding.saveBody": "临时回答默认不会进入历史。点击保存可保留完整回答，选中回答片段后可只保存节选。",
      "onboarding.annotationTitle": "添加一条批注",
      "onboarding.annotationBody": "选中原文后打开输入框，输入意见并点击带图标的「批注」。该操作只暂存，不会调用模型。",
      "onboarding.basketTitle": "整理并发送批注",
      "onboarding.basketBody": "批注会暂存在右下角。点击批注篮可以编辑或删除，也可将它拖入 AI 输入框；失败时会自动复制。",
      "onboarding.doneTitle": "设置完成",
      "onboarding.doneBody": "现在可以回到任意普通网页开始使用。以后可在设置页的帮助区域重新打开本教程。",
      "content.annotationEmptyAfterDelete": "本次批注已清空。",
      "content.followupAria": "继续追问",
      "content.followupPlaceholder": "继续围绕这个内容提问",
      "content.followupComposerPlaceholder": "继续追问，Enter 发送，Shift+Enter 换行",
      "content.close": "关闭",
      "content.save": "保存",
      "content.saveExcerpt": "保存节选",
      "content.noSavedAnswers": "这里暂时没有保存的回答。",
      "content.answering": "正在回答",
      "content.delete": "删除",
      "content.deleteSavedAnswer": "删除这条保存的回答",
      "content.defaultQueryTitle": "解释选中文字",
      "content.expandThreadAbout": "展开关于“{term}”的回答",
      "content.collapseThreadAbout": "收起关于“{term}”的回答",
      "content.explain": "解释",
      "content.needQuestion": "请先输入问题。",
      "content.temporaryAnswer": "回答是临时的，点击保存才会进入历史。",
      "content.noAnswerToSave": "还没有可保存的回答。",
      "content.selectAnswerFirst": "请先选中一段回答。",
      "content.excerptSaved": "已保存节选。",
      "content.savedToHistory": "已保存到历史。",
      "content.unsave": "取消收藏",
      "content.unsavedFromHistory": "已取消收藏。",
      "content.deleteCardConfirm": "删除“{term}”的这条回答？",
      "content.recordDeleted": "这条保存记录已经删除。",
      "content.threadQuestion": "问题：{query}",
      "content.threadAnswer": "回答：{answer}",
      "content.threadFollowup": "追问：{query}",
      "content.requestFailed": "请求失败。",
      "content.contextInvalidated": "扩展上下文已失效，请刷新页面后重试。",
      "content.apiFailed": "API 请求失败。",
      "content.backgroundDisconnected": "后台连接已中断，请重试。",
      "content.retry": "重试",
      "content.system.1": "你是“喏这里”的阅读解释助手。",
      "content.system.2": "回答要简洁、准确，帮助用户理解网页中刚划线的词语、句子或概念。",
      "content.system.3": "优先使用中文。",
      "content.system.4": "如果提供了页面上下文，请优先结合上下文判断划线内容的具体含义。",
      "content.system.5": "只有在上下文足以支撑时，才给和当前文章直接相关的短例子；上下文不足时不要编造例子。",
      "content.selectedText": "划线内容",
      "content.question": "问题",
      "content.continueAround": "继续围绕“{term}”回答：{question}",
      "content.contextTitle": "页面上下文",
      "content.contextBefore": "前文",
      "content.contextSelected": "选中",
      "content.contextAfter": "后文",
      "content.none": "无",
      "background.fillBaseUrl": "请先填写 API Base URL。",
      "background.fillApiKey": "请先填写 API Key。",
      "background.noModels": "没有从该接口读到模型列表，请手动填写模型名。",
      "background.fillBaseUrlInSettings": "请先在“喏这里”设置中填写 API Base URL。",
      "background.fillApiKeyInSettings": "请先在“喏这里”设置中填写 API Key。",
      "background.fillModelInSettings": "请先在“喏这里”设置中填写模型名称。",
      "background.cancelled": "请求已取消。",
      "background.unknownError": "未知错误",
      "background.invalidApiKey": "API Key 无效或没有权限。",
      "background.modelMissing": "模型或接口不存在：{message}",
      "background.rateLimited": "请求过于频繁或额度不足。",
      "background.networkFailed": "网络请求失败，请检查 API Base URL 或代理。"
    },
    en: {
      "app.name": "Look Here",
      "app.dialogLabel": "Look Here",
      "app.settingsTitle": "Look Here Settings",
      "app.historyTitle": "Look Here History",
      "app.onboardingTitle": "Look Here Quick Start",
      "app.subtitle": "Memory-based reading assistant",
      "language.auto": "Auto",
      "language.zh": "中文",
      "language.en": "English",
      "provider.volcengine": "Volcengine Ark",
      "provider.zhipu": "Zhipu GLM",
      "provider.siliconflow": "SiliconFlow",
      "provider.ollama": "Local Ollama",
      "provider.lmstudio": "Local LM Studio",
      "provider.custom": "Custom OpenAI-compatible",
      "color.green": "Green",
      "color.orange": "Orange",
      "color.blue": "Blue",
      "color.gray": "Gray",
      "color.pink": "Pink",
      "saveScope.page": "Current page",
      "saveScope.site": "Current domain family",
      "saveScope.all": "All pages",
      "reminder.none": "No reminder, only when selecting the same text",
      "reminder.hoverWeak": "Subtle reminder on hover",
      "reminder.alwaysWeak": "Always subtle reminder",
      "reminder.hoverStrong": "Prominent reminder on hover",
      "reminder.alwaysStrong": "Always prominent reminder",
      "popup.currentPage": "Current page",
      "popup.loading": "Reading status...",
      "popup.refresh": "Inject / Refresh",
      "popup.hideReminders": "Hide reminders",
      "popup.showReminders": "Show reminders",
      "popup.reminderVisibility": "History reminders",
      "popup.remindersVisible": "Showing",
      "popup.remindersHidden": "Hidden",
      "popup.reminderToggleAria": "Toggle history reminder visibility",
      "popup.settings": "Settings",
      "popup.history": "History",
      "popup.actionPriority": "Dot action",
      "popup.explanationFirst": "Explain first",
      "popup.annotationFirst": "Annotate first",
      "popup.actionPriorityAria": "Dot action priority",
      "popup.themeColor": "Theme color",
      "popup.themeColorAria": "Choose a theme color",
      "popup.nonWebPage": "Non-web page",
      "popup.memoryCount": "{memories} memories / {cards} cards",
      "popup.annotationCount": "{history} annotation batches / {active} pending annotations",
      "popup.apiConfigured": "API configured",
      "popup.apiMissing": "API not configured",
      "popup.internalPage": "Browser internal pages cannot be injected. Regular web pages are enabled automatically.",
      "popup.ready": "Regular web pages are enabled automatically. Temporary explanations are not saved by default.",
      "popup.refreshed": "Look Here has been refreshed.",
      "popup.pageReloaded": "The page has been reloaded. The extension will inject automatically.",
      "popup.selectColor": "Choose {color}",
      "options.statusReady": "Applied",
      "options.localSettings": "Local settings",
      "options.navigation": "Settings navigation",
      "options.settingsHeading": "Settings",
      "options.settingsDescription": "Manage your model, asking preferences, and local records.",
      "options.navConnection": "Connection & model",
      "options.navQuestion": "How you ask",
      "options.navMemory": "Memory & reminders",
      "options.navTheme": "Appearance",
      "options.navHelp": "Help",
      "options.navData": "Local data",
      "options.localOnlyNote": "What Was This Again?<br>All settings stay in this browser.",
      "options.connectionDescription": "Connect a model service and choose the model to use.",
      "options.questionDescription": "Choose what click and long-press do after selecting text.",
      "options.memoryDescription": "Control record scope and reading reminders.",
      "options.appearanceDescription": "Choose the theme color for dots and answers.",
      "options.helpDescription": "Review the guide and shortcuts.",
      "options.dataDescription": "View or clear records stored in this browser.",
      "options.explanationHistoryTitle": "Explanation history",
      "options.explanationHistoryDescription": "Browse or clear saved explanations.",
      "options.annotationHistoryTitle": "Annotation history",
      "options.annotationHistoryDescription": "Browse or clear saved annotations.",
      "options.api": "API",
      "options.modelProvider": "Model provider",
      "options.saveSettings": "Save settings",
      "options.refreshModels": "Refresh models",
      "options.testConnection": "Test connection",
      "options.apiHint": "If the model list cannot be fetched, you can still enter an OpenAI-compatible model name manually. Local Ollama/LM Studio can leave API Key empty.",
      "options.privacyNotice": "Privacy notice: generating an explanation sends selected text, your question, and existing page context to the model service you configure. API Keys, saved explanations, and annotations stay in local browser storage; do not select sensitive content and follow that service's privacy policy.",
      "options.question": "Question",
      "options.language": "Language",
      "options.defaultPrompt": "Default Prompt",
      "options.promptHint": "The default prompt follows the selected language automatically; <code>{{term}}</code> represents the selected text.",
      "options.includeContext": "Include surrounding context when asking about selected text",
      "options.actionPriority": "Dot action priority",
      "options.explanationFirst": "Explain first",
      "options.explanationFirstHint": "Click to explain the selection; long-press to ask or annotate.",
      "options.annotationFirst": "Annotate first",
      "options.annotationFirstHint": "Click to ask or annotate; long-press to explain the selection.",
      "options.memoryRules": "Memory rules",
      "options.defaultSaveScope": "Default save scope",
      "options.hideReminders": "Temporarily hide history hover reminders",
      "options.theme": "Theme color",
      "options.themeHint": "The theme color is applied to the dot, input, answer panel, and toolbar popup.",
      "options.historyData": "History data",
      "options.clearMemories": "Clear explanation history",
      "options.openExplanationHistory": "View explanation history",
      "options.openAnnotationHistory": "View annotation history",
      "options.clearAnnotations": "Clear annotation history",
      "options.annotationCount": "{history} annotation batches saved, {active} annotations pending.",
      "options.clearAnnotationsConfirm": "Delete {count} annotation batches? This cannot be undone.",
      "options.annotationsCleared": "Annotation history cleared.",
      "options.help": "Help",
      "options.reopenOnboarding": "View quick start again",
      "options.memoryInitial": "Saved 0 memories.",
      "options.loadFailed": "Load failed: {message}",
      "options.testingApi": "Testing API...",
      "options.connected": "Connected.",
      "options.connectionFailed": "Connection failed.",
      "options.providerAppliedRefresh": "Provider preset applied. You can refresh the model list.",
      "options.providerAppliedManual": "Provider preset applied. Enter the model name manually.",
      "options.modelListUnsupported": "This provider does not support automatic model listing. Enter the model name manually.",
      "options.refreshingModels": "Refreshing model list...",
      "options.refreshFailed": "Refresh failed. You can enter the model name manually.",
      "options.modelsLoaded": "Loaded {count} models. Choose one in Model or enter it manually.",
      "options.noMemories": "There are no history memories yet.",
      "options.clearConfirm": "Clear {count} history memories? This cannot be undone.",
      "options.memoriesCleared": "All history memories have been cleared.",
      "options.memoryCount": "Saved {memories} memories and {cards} answer cards.",
      "history.heading": "All History",
      "history.title": "History",
      "history.tabExplanations": "Explanation history",
      "history.tabAnnotations": "Annotation history",
      "history.annotationHeading": "Annotation history",
      "history.annotationSearchPlaceholder": "Page title, URL, quote, or annotation",
      "history.annotationSummary": "{batches} annotation batches with {items} annotations.",
      "history.annotationEmpty": "No matching annotations. Pending and completed batches are stored locally in your browser.",
      "history.annotationStatusInjected": "Inserted into editor",
      "history.annotationStatusCopied": "Copied",
      "history.annotationStatusPendingPaste": "Copied, waiting for paste",
      "history.annotationStatusPasted": "Pasted",
      "history.annotationStatusCollecting": "Pending",
      "history.annotationStatusInjecting": "Inserting",
      "history.annotationDeleteConfirm": "Delete this annotation batch?",
      "history.openOptions": "Settings",
      "history.toolbarLabel": "History filters",
      "history.search": "Search",
      "history.searchPlaceholder": "Saved terms, answers, websites",
      "history.filter": "Filter",
      "history.filterAll": "All",
      "history.filterCurrentPage": "Current page only",
      "history.filterCurrentSite": "Current site",
      "history.filterGlobal": "All pages",
      "history.loading": "Reading history...",
      "history.loadFailed": "Read failed: {message}",
      "history.summary": "{terms} saved terms, {answers} answers.",
      "history.empty": "No matching history explanations. Temporary explanations do not appear here until you click Save on an answer card.",
      "history.noSummary": "No answer summary yet.",
      "history.unknownSite": "Unknown site",
      "history.linkedLocations": "{count} linked locations",
      "history.answerCount": "{count} answers",
      "history.copy": "Copy",
      "history.openSource": "Open source page",
      "history.collapse": "Collapse",
      "history.expand": "Expand",
      "history.more": "More",
      "history.delete": "Delete",
      "history.excerptAnswer": "Excerpt answer",
      "history.fullAnswer": "Full answer",
      "history.noAnswer": "No answer yet.",
      "history.followup": "Follow-up",
      "history.deleteConfirm": "Delete all history answers for \"{term}\"?",
      "history.copied": "Copied.",
      "history.term": "Term: {term}",
      "history.source": "Source: {source}",
      "history.followupLabel": "Follow-up: {query}",
      "history.answerLabel": "Answer: {answer}",
      "history.unknownTime": "Unknown time",
      "content.waiting": "Waiting for an answer...",
      "content.bubbleExplanationFirstTitle": "Click to explain; long-press to ask or annotate",
      "content.bubbleAnnotationFirstTitle": "Click to ask or annotate; long-press to explain",
      "content.historyHintTitle": "View saved explanations",
      "content.readyToastExplanationFirst": "Look Here has refreshed. Select text, then click the dot to explain or long-press to ask or annotate.",
      "content.readyToastAnnotationFirst": "Look Here has refreshed. Select text, then click the dot to ask or annotate or long-press to explain.",
      "content.savedRecordCount": "{count} saved records",
      "content.customQuestionAria": "Custom question",
      "content.askPlaceholder": "Ask something...",
      "content.send": "Send",
      "content.sendQuestion": "Send question",
      "content.sendFollowup": "Send follow-up",
      "content.annotation": "Annotate",
      "content.saveAnnotation": "Save this annotation",
      "content.annotationSaved": "{count} annotations saved. Drag them into an AI editor, or click here to review.",
      "content.annotationBasketAria": "Annotation basket with {count} annotations. Drag it into an AI editor, or click to review.",
      "content.annotationBasketLabelOne": " annotation",
      "content.annotationBasketLabelMany": " annotations",
      "content.annotationPanelTitle": "Pending annotations · {count}",
      "content.annotationEdit": "Edit",
      "content.annotationDelete": "Delete",
      "content.annotationCopyAll": "Copy all",
      "content.annotationDrop": "Drop to insert {count} annotations",
      "content.annotationInserted": "Inserted into editor",
      "content.annotationCopied": "Copied",
      "content.annotationPasteHere": "Copied. Paste it here.",
      "content.annotationPasteToAi": "Annotations copied. Paste them into the AI editor.",
      "content.annotationFallbackCopied": "Automatic insertion failed. The annotations were copied—just paste them.",
      "content.annotationFallbackFailed": "Automatic insertion and copying both failed. Open the basket to copy manually.",
      "content.annotationPasteComplete": "The matching annotations were pasted.",
      "content.annotationHistoryHint": "You can view annotation history from Settings.",
      "content.annotationNeedNote": "Write an annotation first.",
      "content.annotationTooLong": "Annotations are too long. Shorten them before sending.",
      "content.annotationLimit": "This batch has reached 50 annotations. Send or organize it first.",
      "content.annotationSelectionTooLong": "The selected text is too long (maximum 2,000 characters).",
      "content.annotationAnchorMissing": "Original location changed",
      "content.annotationCopyFailed": "Copy failed. Check browser permissions and try again.",
      "content.annotationChangedAfterCopy": "Annotations changed. Copy or drag them again.",
      "onboarding.skip": "Skip tutorial",
      "onboarding.back": "Back",
      "onboarding.next": "Next",
      "onboarding.start": "Start using",
      "onboarding.progress": "Step {current} of {total}",
      "onboarding.welcomeTitle": "Welcome to Look Here",
      "onboarding.welcomeBody": "Select text on a webpage to get an explanation, ask follow-ups, save answers, and organize feedback as annotations.",
      "onboarding.modelTitle": "Connect your model service",
      "onboarding.modelBody": "Choose a provider and enter the connection details. API Keys stay in local browser storage; generating an explanation sends selected text, your question, and existing page context to the model service you configure. Do not select sensitive content and follow that service's privacy policy.",
      "onboarding.selectionTitle": "Select text and use the dot",
      "onboarding.selectionBody": "By default, click the dot to explain and long-press to ask or annotate. Switch to Annotate first from the popup or Settings. Available page context is included.",
      "onboarding.customTitle": "Ask or annotate",
      "onboarding.customBody": "The composer can ask the AI or save an annotation locally. After an answer arrives, use the composer below it for follow-ups.",
      "onboarding.saveTitle": "Save only what matters",
      "onboarding.saveBody": "Temporary answers are not added to history automatically. Save the full answer, or select part of it and save only that excerpt.",
      "onboarding.annotationTitle": "Add an annotation",
      "onboarding.annotationBody": "Select source text, open the composer, enter your note, and choose Annotate. It is saved locally without calling the model.",
      "onboarding.basketTitle": "Review and send annotations",
      "onboarding.basketBody": "Annotations wait in the lower-right basket. Click to edit or delete, or drag the basket into an AI editor; failed insertion falls back to copying.",
      "onboarding.doneTitle": "You are ready",
      "onboarding.doneBody": "Return to any regular webpage to begin. You can reopen this quick start from the Help section in Settings.",
      "content.annotationEmptyAfterDelete": "The annotation batch is empty.",
      "content.followupAria": "Continue asking",
      "content.followupPlaceholder": "Ask a follow-up about this",
      "content.followupComposerPlaceholder": "Follow up, Enter to send, Shift+Enter for newline",
      "content.close": "Close",
      "content.save": "Save",
      "content.saveExcerpt": "Save excerpt",
      "content.noSavedAnswers": "There are no saved answers yet.",
      "content.answering": "Answering",
      "content.delete": "Delete",
      "content.deleteSavedAnswer": "Delete this saved answer",
      "content.defaultQueryTitle": "Explain selected text",
      "content.expandThreadAbout": "Expand answers about \"{term}\"",
      "content.collapseThreadAbout": "Collapse answers about \"{term}\"",
      "content.explain": "Explain",
      "content.needQuestion": "Enter a question first.",
      "content.temporaryAnswer": "This answer is temporary. Click Save to add it to history.",
      "content.noAnswerToSave": "There is no answer to save yet.",
      "content.selectAnswerFirst": "Select part of an answer first.",
      "content.excerptSaved": "Excerpt saved.",
      "content.savedToHistory": "Saved to history.",
      "content.unsave": "Remove from history",
      "content.unsavedFromHistory": "Removed from history.",
      "content.deleteCardConfirm": "Delete this saved answer for \"{term}\"?",
      "content.recordDeleted": "This saved record has been deleted.",
      "content.threadQuestion": "Question: {query}",
      "content.threadAnswer": "Answer: {answer}",
      "content.threadFollowup": "Follow-up: {query}",
      "content.requestFailed": "Request failed.",
      "content.contextInvalidated": "The extension context expired. Refresh the page and try again.",
      "content.apiFailed": "API request failed.",
      "content.backgroundDisconnected": "The background connection was interrupted. Try again.",
      "content.retry": "Retry",
      "content.system.1": "You are the reading explanation assistant for \"Look Here\".",
      "content.system.2": "Answer concisely and accurately to help the user understand the selected word, sentence, or concept on the page.",
      "content.system.3": "Use English by default.",
      "content.system.4": "If page context is provided, use it first to determine the selected text's meaning in this article.",
      "content.system.5": "Only give article-specific examples when the context supports them; do not invent examples when context is insufficient.",
      "content.selectedText": "Selected text",
      "content.question": "Question",
      "content.continueAround": "Continue answering about \"{term}\": {question}",
      "content.contextTitle": "Page context",
      "content.contextBefore": "Before",
      "content.contextSelected": "Selected",
      "content.contextAfter": "After",
      "content.none": "None",
      "background.fillBaseUrl": "Enter API Base URL first.",
      "background.fillApiKey": "Enter API Key first.",
      "background.noModels": "No models were returned by this endpoint. Enter the model name manually.",
      "background.fillBaseUrlInSettings": "Enter API Base URL in Look Here settings first.",
      "background.fillApiKeyInSettings": "Enter API Key in Look Here settings first.",
      "background.fillModelInSettings": "Enter a model name in Look Here settings first.",
      "background.cancelled": "Request cancelled.",
      "background.unknownError": "Unknown error",
      "background.invalidApiKey": "API Key is invalid or unauthorized.",
      "background.modelMissing": "Model or endpoint not found: {message}",
      "background.rateLimited": "Requests are too frequent or quota is insufficient.",
      "background.networkFailed": "Network request failed. Check API Base URL or proxy."
    }
  };

  const MODEL_PROVIDERS = [
    { id: "deepseek", label: "DeepSeek", apiBaseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat", supportsModelList: true },
    { id: "kimi", label: "Kimi", apiBaseUrl: "https://api.moonshot.cn/v1", defaultModel: "moonshot-v1-8k", supportsModelList: true },
    { id: "volcengine", label: "火山方舟", labelKey: "provider.volcengine", apiBaseUrl: "https://ark.cn-beijing.volces.com/api/v3", defaultModel: "", supportsModelList: false },
    { id: "zhipu", label: "智谱 GLM", labelKey: "provider.zhipu", apiBaseUrl: "https://open.bigmodel.cn/api/paas/v4", defaultModel: "glm-4-flash", supportsModelList: true },
    { id: "minimax", label: "MiniMax", apiBaseUrl: "https://api.minimax.chat/v1", defaultModel: "MiniMax-Text-01", supportsModelList: false },
    { id: "siliconflow", label: "硅基流动", labelKey: "provider.siliconflow", apiBaseUrl: "https://api.siliconflow.cn/v1", defaultModel: "deepseek-ai/DeepSeek-V3", supportsModelList: true },
    { id: "openai", label: "OpenAI", apiBaseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4.1-mini", supportsModelList: true },
    { id: "openrouter", label: "OpenRouter", apiBaseUrl: "https://openrouter.ai/api/v1", defaultModel: "openai/gpt-4.1-mini", supportsModelList: true },
    { id: "groq", label: "Groq", apiBaseUrl: "https://api.groq.com/openai/v1", defaultModel: "llama-3.3-70b-versatile", supportsModelList: true },
    { id: "ollama", label: "本地 Ollama", labelKey: "provider.ollama", apiBaseUrl: "http://localhost:11434/v1", defaultModel: "llama3.1", supportsModelList: true, allowEmptyApiKey: true },
    { id: "lmstudio", label: "本地 LM Studio", labelKey: "provider.lmstudio", apiBaseUrl: "http://localhost:1234/v1", defaultModel: "local-model", supportsModelList: true, allowEmptyApiKey: true },
    { id: "custom", label: "自定义 OpenAI-compatible", labelKey: "provider.custom", apiBaseUrl: "", defaultModel: "", supportsModelList: true }
  ];

  const THEME_COLORS = [
    { id: "green", label: "绿", labelKey: "color.green", value: "#6f8f7b", strong: "#466453", soft: "rgba(111, 143, 123, 0.16)", foreground: "#ffffff", border: "rgba(111, 143, 123, 0.34)", shadow: "rgba(70, 100, 83, 0.24)", rgb: "111, 143, 123" },
    { id: "orange", label: "橙", labelKey: "color.orange", value: "#c98257", strong: "#914a20", soft: "rgba(201, 130, 87, 0.16)", foreground: "#ffffff", border: "rgba(201, 130, 87, 0.34)", shadow: "rgba(145, 74, 32, 0.24)", rgb: "201, 130, 87" },
    { id: "blue", label: "蓝", labelKey: "color.blue", value: "#6f89a6", strong: "#405f82", soft: "rgba(111, 137, 166, 0.16)", foreground: "#ffffff", border: "rgba(111, 137, 166, 0.34)", shadow: "rgba(64, 95, 130, 0.24)", rgb: "111, 137, 166" },
    { id: "gray", label: "灰", labelKey: "color.gray", value: "#85837d", strong: "#55534e", soft: "rgba(133, 131, 125, 0.16)", foreground: "#ffffff", border: "rgba(133, 131, 125, 0.34)", shadow: "rgba(85, 83, 78, 0.24)", rgb: "133, 131, 125" },
    { id: "pink", label: "粉", labelKey: "color.pink", value: "#bd7f83", strong: "#884e53", soft: "rgba(189, 127, 131, 0.16)", foreground: "#ffffff", border: "rgba(189, 127, 131, 0.34)", shadow: "rgba(136, 78, 83, 0.24)", rgb: "189, 127, 131" }
  ];

  const PROMPT_TEMPLATES = [
    {
      id: "define",
      label: "定义",
      labelEn: "Define",
      prompt: "请用简洁中文解释“{{term}}”的定义，说明它常出现在哪些语境，并给出 1 个例子。",
      promptEn: "Briefly define \"{{term}}\", explain common contexts where it appears, and give one example."
    },
    {
      id: "translate",
      label: "翻译",
      labelEn: "Translate",
      prompt: "请翻译“{{term}}”。如果它是英文，请给出自然中文译法；如果它是中文，请给出英文译法，并解释语气差异。",
      promptEn: "Translate \"{{term}}\". If it is English, give a natural Chinese translation; if it is Chinese, give an English translation and explain tone differences."
    },
    {
      id: "example",
      label: "举例",
      labelEn: "Examples",
      prompt: "请围绕“{{term}}”给出 2 个简短例子：一个直观例子，一个更贴近技术或学习场景的例子。",
      promptEn: "Give two short examples for \"{{term}}\": one intuitive example and one closer to a technical or learning context."
    },
    {
      id: "summarize",
      label: "总结",
      labelEn: "Summarize",
      prompt: "请把“{{term}}”压缩成 3 个要点，帮助我快速记住它。",
      promptEn: "Summarize \"{{term}}\" into three points that make it easy to remember."
    }
  ];

  const SAVE_SCOPES = {
    page: "当前页面",
    site: "当前域名家族",
    all: "所有页面"
  };

  const REMINDER_MODES = {
    none: "无提示，仅选中同词时提示",
    hoverWeak: "鼠标移上去后弱提示",
    alwaysWeak: "始终弱提示",
    hoverStrong: "鼠标移上去后明显提示",
    alwaysStrong: "始终明显提示"
  };

  const SELECTION_ACTION_PRIORITIES = {
    explanationFirst: "explanationFirst",
    annotationFirst: "annotationFirst"
  };

  const DEFAULT_SETTINGS = {
    apiBaseUrl: "https://api.deepseek.com/v1",
    apiKey: "",
    modelProvider: "deepseek",
    model: "deepseek-chat",
    language: "auto",
    defaultQuestion: getDefaultQuestion("zh"),
    highlightColor: "#c98257",
    highlightMode: "background",
    linePattern: "dotted",
    matchWholeWord: true,
    caseSensitive: false,
    includePageContext: true,
    selectionActionPriority: SELECTION_ACTION_PRIORITIES.explanationFirst,
    defaultSaveScope: "all",
    defaultReminder: "hoverWeak",
    hideReminders: false
  };

  const CSS = {
    highlightClass: "inlineai-highlight",
    localHighlightClass: "inlineai-local-highlight",
    highlightAttribute: "data-inlineai-term-key"
  };

  const PORTS = {
    stream: "inlineai-stream"
  };

  const LIMITS = {
    maxHistoryEntries: 5,
    maxTermKeyLength: 120,
    maxSelectionLength: 240,
    maxAnnotationSelectionLength: 2000,
    maxAnnotationNoteLength: 4000,
    maxAnnotationsPerBatch: 50,
    maxAnnotationPayloadLength: 60000
  };

  function normalizeTerm(term) {
    return String(term || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()
      .slice(0, LIMITS.maxTermKeyLength);
  }

  function mergeSettings(saved) {
    const source = saved || {};
    const migratedMode = source.highlightMode || migrateLegacyHighlightStyle(source.highlightStyle);
    const migratedColor = getThemePreset(source.highlightColor).value;
    const language = LANGUAGES[source.language] ? source.language : DEFAULT_SETTINGS.language;

    return {
      ...DEFAULT_SETTINGS,
      ...source,
      modelProvider: source.modelProvider || DEFAULT_SETTINGS.modelProvider,
      language,
      defaultQuestion: getDefaultQuestion(language),
      highlightColor: migratedColor,
      highlightMode: migratedMode,
      linePattern: source.linePattern || DEFAULT_SETTINGS.linePattern,
      matchWholeWord: source.matchWholeWord !== false,
      caseSensitive: Boolean(source.caseSensitive),
      includePageContext: source.includePageContext !== false,
      selectionActionPriority: SELECTION_ACTION_PRIORITIES[source.selectionActionPriority]
        ? source.selectionActionPriority
        : DEFAULT_SETTINGS.selectionActionPriority,
      defaultSaveScope: SAVE_SCOPES[source.defaultSaveScope] ? source.defaultSaveScope : DEFAULT_SETTINGS.defaultSaveScope,
      defaultReminder: REMINDER_MODES[source.defaultReminder] ? source.defaultReminder : DEFAULT_SETTINGS.defaultReminder,
      hideReminders: Boolean(source.hideReminders)
    };
  }

  function normalizeMemoryCards(memories) {
    if (!memories || typeof memories !== "object" || Array.isArray(memories)) {
      return {};
    }

    return Object.fromEntries(Object.entries(memories).map(([memoryId, memory]) => {
      if (!memory || typeof memory !== "object" || !Array.isArray(memory.cards)) {
        return [memoryId, memory];
      }

      const usedCardIds = new Set();
      const cards = [];
      memory.cards.forEach((card, cardIndex) => {
        if (!card || typeof card !== "object") {
          return;
        }
        const rootSourceMessageId = String(card.sourceMessageId || card.id || `legacy-root-${cardIndex}`);
        const rootCardId = uniqueMemoryCardId(String(card.id || rootSourceMessageId), usedCardIds, `legacy-card-${cardIndex}`);
        const root = {
          ...card,
          id: rootCardId,
          sourceMessageId: rootSourceMessageId,
          threadId: String(card.threadId || rootSourceMessageId),
          parentMessageId: card.parentMessageId || "",
          savedAt: card.savedAt || card.createdAt || memory.savedAt || 0
        };
        delete root.followups;
        cards.push(root);

        (Array.isArray(card.followups) ? card.followups : []).forEach((followup, followupIndex) => {
          if (!followup || typeof followup !== "object") {
            return;
          }
          const sourceMessageId = String(followup.sourceMessageId || followup.id || `${rootSourceMessageId}-followup-${followupIndex}`);
          const id = uniqueMemoryCardId(String(followup.id || sourceMessageId), usedCardIds, `${rootCardId}-followup-${followupIndex}`);
          cards.push({
            id,
            sourceMessageId,
            threadId: root.threadId,
            parentMessageId: rootSourceMessageId,
            query: followup.query || "",
            queryKind: followup.queryKind || "custom",
            response: followup.response || "",
            kind: followup.kind || "full",
            createdAt: followup.createdAt || root.createdAt || 0,
            savedAt: followup.savedAt || root.savedAt || root.createdAt || 0,
            synced: true
          });
        });
      });

      return [memoryId, { ...memory, cards }];
    }));
  }

  function uniqueMemoryCardId(candidate, usedIds, fallback) {
    const base = candidate || fallback;
    let id = base;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${base}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);
    return id;
  }

  async function ensureStorageSchema(storageArea) {
    const area = storageArea || global.chrome?.storage?.local;
    if (!area) {
      return;
    }

    const stored = await area.get([
      STORAGE_KEYS.schemaVersion,
      STORAGE_KEYS.settings,
      STORAGE_KEYS.memories,
      STORAGE_KEYS.annotationBatches,
      STORAGE_KEYS.activeAnnotationBatches,
      STORAGE_KEYS.terms,
      STORAGE_KEYS.answers
    ]);
    const patch = {};
    const normalizedSettings = mergeSettings(stored[STORAGE_KEYS.settings]);
    if (stored[STORAGE_KEYS.settings] && JSON.stringify(normalizedSettings) !== JSON.stringify(stored[STORAGE_KEYS.settings])) {
      patch[STORAGE_KEYS.settings] = normalizedSettings;
    }
    if (!stored[STORAGE_KEYS.memories] || typeof stored[STORAGE_KEYS.memories] !== "object") {
      patch[STORAGE_KEYS.memories] = {};
    } else {
      const normalizedMemories = normalizeMemoryCards(stored[STORAGE_KEYS.memories]);
      if (JSON.stringify(normalizedMemories) !== JSON.stringify(stored[STORAGE_KEYS.memories])) {
        patch[STORAGE_KEYS.memories] = normalizedMemories;
      }
    }
    if (!stored[STORAGE_KEYS.annotationBatches] || typeof stored[STORAGE_KEYS.annotationBatches] !== "object") patch[STORAGE_KEYS.annotationBatches] = {};
    if (!stored[STORAGE_KEYS.activeAnnotationBatches] || typeof stored[STORAGE_KEYS.activeAnnotationBatches] !== "object") patch[STORAGE_KEYS.activeAnnotationBatches] = {};
    if (stored[STORAGE_KEYS.schemaVersion] !== CURRENT_SCHEMA_VERSION) patch[STORAGE_KEYS.schemaVersion] = CURRENT_SCHEMA_VERSION;
    if (Object.keys(patch).length) await area.set(patch);
    if (stored[STORAGE_KEYS.schemaVersion] !== CURRENT_SCHEMA_VERSION ||
        stored[STORAGE_KEYS.terms] !== undefined || stored[STORAGE_KEYS.answers] !== undefined) {
      await area.remove([STORAGE_KEYS.terms, STORAGE_KEYS.answers]);
    }
  }

  function migrateLegacyHighlightStyle(style) {
    if (style === "underline") {
      return "underline";
    }
    if (style === "box") {
      return "box";
    }
    return DEFAULT_SETTINGS.highlightMode;
  }

  function getThemePreset(value) {
    const normalized = String(value || "").toLowerCase();
    return THEME_COLORS.find((preset) => preset.id === normalized || preset.value.toLowerCase() === normalized)
      || THEME_COLORS.find((preset) => preset.value === DEFAULT_SETTINGS.highlightColor)
      || THEME_COLORS[0];
  }

  function resolveLanguage(settingLanguage, runtimeLanguage) {
    const requested = LANGUAGES[settingLanguage] ? settingLanguage : "auto";
    if (requested !== "auto") {
      return requested;
    }

    const runtime = String(
      runtimeLanguage ||
      global.chrome?.i18n?.getUILanguage?.() ||
      global.navigator?.language ||
      ""
    ).toLowerCase();

    if (runtime.startsWith("en")) {
      return "en";
    }
    return "zh";
  }

  function getEffectiveLanguage(settings) {
    return resolveLanguage(settings?.language || DEFAULT_SETTINGS.language);
  }

  function getDefaultQuestion(language) {
    return DEFAULT_PROMPTS[resolveLanguage(language)] || DEFAULT_PROMPTS.zh;
  }

  function t(key, params, language) {
    let interpolation = params || {};
    let targetLanguage = language;
    if (typeof params === "string" && !language) {
      targetLanguage = params;
      interpolation = {};
    }
    const lang = resolveLanguage(targetLanguage);
    const template = TRANSLATIONS[lang]?.[key] || TRANSLATIONS.zh[key] || key;
    return template.replace(/\{(\w+)\}/g, (_, name) =>
      Object.prototype.hasOwnProperty.call(interpolation, name) ? String(interpolation[name]) : `{${name}}`
    );
  }

  function applyI18n(root, language) {
    const scope = root || global.document;
    if (!scope?.querySelectorAll) {
      return;
    }
    const lang = resolveLanguage(language);
    const doc = scope.ownerDocument || scope;

    if (doc?.documentElement) {
      doc.documentElement.lang = lang === "en" ? "en" : "zh-CN";
    }

    scope.querySelectorAll("[data-i18n]").forEach((node) => {
      node.textContent = t(node.dataset.i18n, lang);
    });
    scope.querySelectorAll("[data-i18n-html]").forEach((node) => {
      node.innerHTML = t(node.dataset.i18nHtml, lang);
    });
    scope.querySelectorAll("[data-i18n-placeholder]").forEach((node) => {
      node.setAttribute("placeholder", t(node.dataset.i18nPlaceholder, lang));
    });
    scope.querySelectorAll("[data-i18n-title]").forEach((node) => {
      node.setAttribute("title", t(node.dataset.i18nTitle, lang));
    });
    scope.querySelectorAll("[data-i18n-aria-label]").forEach((node) => {
      node.setAttribute("aria-label", t(node.dataset.i18nAriaLabel, lang));
    });
    scope.querySelectorAll("[data-i18n-value]").forEach((node) => {
      node.setAttribute("value", t(node.dataset.i18nValue, lang));
    });
    const titleNode = doc?.querySelector?.("title[data-i18n]");
    if (titleNode) {
      doc.title = t(titleNode.dataset.i18n, lang);
    }
  }

  function providerLabel(provider, language) {
    return provider?.labelKey ? t(provider.labelKey, language) : provider?.label || "";
  }

  function colorLabel(color, language) {
    return color?.labelKey ? t(color.labelKey, language) : color?.label || "";
  }

  function saveScopeLabel(scope, language) {
    return t(`saveScope.${scope}`, language);
  }

  function reminderModeLabel(mode, language) {
    return t(`reminder.${mode}`, language);
  }

  function selectionActionForGesture(settings, gesture) {
    const priority = SELECTION_ACTION_PRIORITIES[settings?.selectionActionPriority]
      ? settings.selectionActionPriority
      : DEFAULT_SETTINGS.selectionActionPriority;
    const annotationFirst = priority === SELECTION_ACTION_PRIORITIES.annotationFirst;
    return gesture === "long"
      ? (annotationFirst ? "explain" : "compose")
      : (annotationFirst ? "compose" : "explain");
  }

  function getModelProvider(settings) {
    return MODEL_PROVIDERS.find((provider) => provider.id === settings?.modelProvider) || null;
  }

  function canUseEmptyApiKey(settings) {
    return Boolean(getModelProvider(settings)?.allowEmptyApiKey) ||
      /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(settings?.apiBaseUrl || "");
  }

  function isModelConfigured(settings) {
    return Boolean(
      String(settings?.apiBaseUrl || "").trim() &&
      String(settings?.model || "").trim() &&
      (String(settings?.apiKey || "").trim() || canUseEmptyApiKey(settings))
    );
  }

  function isDefaultPromptQuestion(question, term) {
    const normalized = normalizeComparablePrompt(question);
    if (!normalized) {
      return true;
    }
    const candidates = [
      ...Object.values(DEFAULT_PROMPTS),
      ...LEGACY_DEFAULT_PROMPTS
    ];
    return candidates.some((prompt) =>
      normalizeComparablePrompt(applyTerm(prompt, term)) === normalized ||
      normalizeComparablePrompt(prompt) === normalized
    );
  }

  function applyTerm(prompt, term) {
    return String(prompt || "").replaceAll("{{term}}", term || "");
  }

  function normalizeComparablePrompt(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function completionUrl(baseUrl) {
    const trimmed = String(baseUrl || "").trim().replace(/\/+$/, "");
    if (!trimmed) {
      return "";
    }
    if (/\/chat\/completions$/i.test(trimmed)) {
      return trimmed;
    }
    return `${trimmed}/chat/completions`;
  }

  global.InlineAIConstants = {
    STORAGE_KEYS,
    CURRENT_SCHEMA_VERSION,
    MESSAGE_TYPES,
    LANGUAGES,
    DEFAULT_PROMPTS,
    MODEL_PROVIDERS,
    THEME_COLORS,
    DEFAULT_SETTINGS,
    SAVE_SCOPES,
    REMINDER_MODES,
    SELECTION_ACTION_PRIORITIES,
    PROMPT_TEMPLATES,
    CSS,
    PORTS,
    LIMITS,
    normalizeTerm,
    mergeSettings,
    normalizeMemoryCards,
    getThemePreset,
    ensureStorageSchema,
    resolveLanguage,
    getEffectiveLanguage,
    getDefaultQuestion,
    t,
    applyI18n,
    providerLabel,
    colorLabel,
    saveScopeLabel,
    reminderModeLabel,
    selectionActionForGesture,
    getModelProvider,
    canUseEmptyApiKey,
    isModelConfigured,
    isDefaultPromptQuestion,
    completionUrl
  };
})(globalThis);

(function exposeInlineAIAnnotations(global) {
  "use strict";

  const STATUS = Object.freeze({
    collecting: "collecting",
    injecting: "injecting",
    copiedPendingPaste: "copied_pending_paste",
    injected: "injected",
    copiedManual: "copied_manual",
    pastedAfterFallback: "pasted_after_fallback"
  });

  const LIMITS = Object.freeze({
    maxSelectionLength: 2000,
    maxNoteLength: 4000,
    maxItemsPerBatch: 50,
    maxPayloadLength: 60000
  });

  const TERMINAL = new Set([STATUS.injected, STATUS.copiedManual, STATUS.pastedAfterFallback]);
  const TRANSITIONS = Object.freeze({
    [STATUS.collecting]: [STATUS.injecting, STATUS.copiedManual],
    [STATUS.injecting]: [STATUS.injected, STATUS.copiedPendingPaste, STATUS.collecting],
    [STATUS.copiedPendingPaste]: [STATUS.pastedAfterFallback, STATUS.collecting, STATUS.injecting, STATUS.copiedManual],
    [STATUS.injected]: [],
    [STATUS.copiedManual]: [],
    [STATUS.pastedAfterFallback]: []
  });

  function normalizeText(value) {
    return String(value || "")
      .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t\f\v]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function comparableText(value) {
    return normalizeText(value).replace(/\s+/g, " ");
  }

  function hashText(value) {
    const input = comparableText(value);
    let hash = 2166136261;
    for (let index = 0; index < input.length; index += 1) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return `fnv1a_${(hash >>> 0).toString(16).padStart(8, "0")}`;
  }

  function createId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function pageKeyFor(locationLike) {
    const source = locationLike || global.location;
    if (!source) return "";
    const origin = String(source.origin || "");
    const pathname = String(source.pathname || "");
    const search = String(source.search || "");
    const hostname = String(source.hostname || "").toLowerCase();
    const hash = String(source.hash || "");
    const usesHashConversation = /(^|\.)(poe\.com|you\.com)$/i.test(hostname) && hash.length > 1;
    return `${origin}${pathname}${search}${usesHashConversation ? hash : ""}`;
  }

  function contextText(context) {
    if (!context) return "";
    return normalizeText([context.before, context.selected, context.after].filter(Boolean).join(" "));
  }

  function normalizeItem(item, index) {
    const now = Date.now();
    const quote = normalizeText(item?.quote || item?.anchor?.exact);
    const note = normalizeText(item?.note);
    return {
      id: item?.id || createId("annotation"),
      quote: quote.slice(0, LIMITS.maxSelectionLength),
      note: note.slice(0, LIMITS.maxNoteLength),
      context: item?.context ? {
        before: String(item.context.before || ""),
        selected: String(item.context.selected || quote),
        after: String(item.context.after || "")
      } : null,
      anchor: item?.anchor || null,
      anchorState: item?.anchorState === "missing" ? "missing" : "ready",
      matchCount: Number(item?.matchCount) || 1,
      order: Number.isFinite(Number(item?.order)) ? Number(item.order) : index,
      createdAt: Number(item?.createdAt) || now,
      updatedAt: Number(item?.updatedAt) || Number(item?.createdAt) || now
    };
  }

  function sortItems(items) {
    return (items || []).map(normalizeItem).filter((item) => item.quote && item.note).sort((left, right) =>
      left.order - right.order || left.createdAt - right.createdAt || left.id.localeCompare(right.id)
    ).map((item, order) => ({ ...item, order }));
  }

  function normalizeBatch(batch) {
    const now = Date.now();
    const status = Object.values(STATUS).includes(batch?.status) ? batch.status : STATUS.collecting;
    return {
      id: batch?.id || createId("batch"),
      pageKey: String(batch?.pageKey || ""),
      pageUrl: String(batch?.pageUrl || batch?.pageKey || ""),
      pageTitle: String(batch?.pageTitle || ""),
      siteHost: String(batch?.siteHost || ""),
      status,
      items: sortItems(batch?.items),
      delivery: {
        method: String(batch?.delivery?.method || ""),
        attemptedAt: Number(batch?.delivery?.attemptedAt) || 0,
        completedAt: Number(batch?.delivery?.completedAt) || 0,
        payloadHash: String(batch?.delivery?.payloadHash || ""),
        failureReason: String(batch?.delivery?.failureReason || "")
      },
      createdAt: Number(batch?.createdAt) || now,
      updatedAt: Number(batch?.updatedAt) || Number(batch?.createdAt) || now,
      completedAt: Number(batch?.completedAt) || 0
    };
  }

  function createBatch(meta) {
    const now = Date.now();
    return normalizeBatch({
      id: createId("batch"),
      pageKey: meta?.pageKey,
      pageUrl: meta?.pageUrl,
      pageTitle: meta?.pageTitle,
      siteHost: meta?.siteHost,
      status: STATUS.collecting,
      items: [],
      createdAt: now,
      updatedAt: now
    });
  }

  function buildAnnotationPrompt(batchInput, language) {
    const batch = normalizeBatch(batchInput);
    const items = batch.items;
    const english = String(language || "").toLowerCase().startsWith("en");
    const quoteCounts = items.reduce((counts, item) => {
      const key = comparableText(item.quote);
      counts.set(key, (counts.get(key) || 0) + 1);
      return counts;
    }, new Map());
    const header = english
      ? "I have several annotations on the response above. Please address each one in relation to the quoted text:"
      : "我对上面的回答有几处批注，请结合对应原文逐条回应：";
    const entries = items.map((item) => {
      const quote = indentPromptText(item.quote, "  ");
      const note = indentPromptText(item.note, "  ");
      const ambiguous = quoteCounts.get(comparableText(item.quote)) > 1 || item.matchCount > 1;
      const needsContext = comparableText(item.quote).length < 12 || ambiguous || item.anchorState === "missing";
      const context = needsContext ? contextText(item.context) : "";
      if (english) {
        return `- Original: “${quote}”\n  My annotation: ${note}${context ? `\n  Related context: ${indentPromptText(context, "  ")}` : ""}`;
      }
      return `- 原文：「${quote}」\n  我的批注：${note}${context ? `\n  相关上下文：${indentPromptText(context, "  ")}` : ""}`;
    });
    return entries.length ? `${header}\n\n${entries.join("\n\n")}` : "";
  }

  function indentPromptText(value, indent) {
    return normalizeText(value).replace(/\n/g, `\n${indent}`);
  }

  function formatAnnotationBatch(batchInput, language) {
    return buildAnnotationPrompt(batchInput, language);
  }

  function payloadInfo(batch, language) {
    const text = buildAnnotationPrompt(batch, language);
    return { text, hash: hashText(text), tooLong: text.length > LIMITS.maxPayloadLength, length: text.length };
  }

  function canTransition(from, to) {
    return Boolean(TRANSITIONS[from]?.includes(to));
  }

  function transitionBatch(batchInput, nextStatus, details) {
    const batch = normalizeBatch(batchInput);
    if (!canTransition(batch.status, nextStatus)) {
      throw new Error(`Illegal annotation transition: ${batch.status} -> ${nextStatus}`);
    }
    const now = Number(details?.at) || Date.now();
    batch.status = nextStatus;
    batch.updatedAt = now;
    batch.delivery = { ...batch.delivery, ...(details?.delivery || {}) };
    if (nextStatus === STATUS.injecting) batch.delivery.attemptedAt = now;
    if (TERMINAL.has(nextStatus)) {
      batch.completedAt = now;
      batch.delivery.completedAt = now;
    }
    return batch;
  }

  function resetAfterEdit(batchInput) {
    const batch = normalizeBatch(batchInput);
    batch.updatedAt = Date.now();
    if (batch.status === STATUS.copiedPendingPaste) {
      batch.status = STATUS.collecting;
      batch.delivery.payloadHash = "";
      batch.delivery.failureReason = "";
    }
    return batch;
  }

  function matchesPayload({ payload, pastedText, editorText, inputType, pasteEvent }) {
    if (!pasteEvent && inputType !== "insertFromPaste") return false;
    const expected = comparableText(payload);
    const pasted = comparableText(pastedText);
    const editor = comparableText(editorText);
    if (!expected) return false;
    const directMatch = pasted && hashText(pasted) === hashText(expected);
    const normalizedMatch = pasted === expected;
    return Boolean((directMatch || normalizedMatch) && editor.includes(expected));
  }

  function statusLabelKey(status) {
    return ({
      [STATUS.injected]: "history.annotationStatusInjected",
      [STATUS.copiedManual]: "history.annotationStatusCopied",
      [STATUS.copiedPendingPaste]: "history.annotationStatusPendingPaste",
      [STATUS.pastedAfterFallback]: "history.annotationStatusPasted",
      [STATUS.collecting]: "history.annotationStatusCollecting",
      [STATUS.injecting]: "history.annotationStatusInjecting"
    })[status] || "history.annotationStatusCollecting";
  }

  global.InlineAIAnnotations = Object.freeze({
    STATUS, LIMITS, TRANSITIONS, normalizeText, comparableText, hashText, pageKeyFor,
    normalizeItem, normalizeBatch, createBatch, sortItems, buildAnnotationPrompt, formatAnnotationBatch,
    payloadInfo, canTransition, transitionBatch, resetAfterEdit, matchesPayload,
    statusLabelKey, contextText, createId
  });
})(globalThis);

(function exposeInlineAIAnnotationRuntime(global) {
  "use strict";

  const A = global.InlineAIAnnotations;
  if (!A) return;

  const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "url", "tel", "password", ""]);

  function nodeText(root) {
    return String(root?.innerText || root?.textContent || "");
  }

  function anchorText(root) {
    return String(root?.textContent || "");
  }

  function findReadableRoot(node) {
    let element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    const selectors = [
      "[data-message-author-role]", "[data-testid*='conversation-turn']", "article",
      "[role='article']", "main p", "main li", "p", "li", "blockquote"
    ];
    while (element && element !== document.body) {
      if (selectors.some((selector) => element.matches?.(selector)) && nodeText(element).trim().length >= 16) return element;
      element = element.parentElement;
    }
    return node?.parentElement || document.body;
  }

  function textOffset(root, boundaryNode, boundaryOffset) {
    const range = document.createRange();
    range.selectNodeContents(root);
    try {
      range.setEnd(boundaryNode, boundaryOffset);
      return range.toString().length;
    } catch (_) {
      return -1;
    }
  }

  function createAnchor(range, exact) {
    const root = findReadableRoot(range.commonAncestorContainer);
    const text = anchorText(root);
    const start = textOffset(root, range.startContainer, range.startOffset);
    const end = textOffset(root, range.endContainer, range.endOffset);
    const rawExact = String(range.toString() || exact || "");
    const role = root.getAttribute?.("role") || "";
    const messageRole = root.getAttribute?.("data-message-author-role") || "";
    return {
      version: 1,
      exact: rawExact,
      prefix: start >= 0 ? text.slice(Math.max(0, start - 64), start) : "",
      suffix: end >= 0 ? text.slice(end, end + 64) : "",
      textStart: start,
      textEnd: end,
      rootHint: {
        tagName: root.tagName || "",
        role,
        messageRole,
        testId: root.getAttribute?.("data-testid") || ""
      }
    };
  }

  function textNodes(root, cache) {
    if (cache?.nodesByRoot?.has(root)) return cache.nodesByRoot.get(root);
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (parent?.closest?.("script,style,noscript,textarea,input,[contenteditable='true']")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) nodes.push(walker.currentNode);
    cache?.nodesByRoot?.set(root, nodes);
    return nodes;
  }

  function rangeFromOffsets(root, start, end, cache) {
    let cursor = 0;
    let startNode = null;
    let endNode = null;
    let startOffset = 0;
    let endOffset = 0;
    for (const node of textNodes(root, cache)) {
      const next = cursor + node.nodeValue.length;
      if (!startNode && start >= cursor && start <= next) {
        startNode = node;
        startOffset = Math.max(0, start - cursor);
      }
      if (end >= cursor && end <= next) {
        endNode = node;
        endOffset = Math.max(0, end - cursor);
        break;
      }
      cursor = next;
    }
    if (!startNode || !endNode) return null;
    const range = document.createRange();
    range.setStart(startNode, Math.min(startOffset, startNode.nodeValue.length));
    range.setEnd(endNode, Math.min(endOffset, endNode.nodeValue.length));
    return range;
  }

  function rootText(root, cache) {
    if (cache?.textByRoot?.has(root)) return cache.textByRoot.get(root);
    const text = anchorText(root);
    cache?.textByRoot?.set(root, text);
    return text;
  }

  function rootsForAnchor(anchor, cache) {
    const hint = anchor?.rootHint || {};
    const selectors = [];
    if (hint.testId) selectors.push(`[data-testid="${CSS.escape(hint.testId)}"]`);
    if (hint.messageRole) selectors.push(`[data-message-author-role="${CSS.escape(hint.messageRole)}"]`);
    if (hint.role) selectors.push(`[role="${CSS.escape(hint.role)}"]`);
    if (/^[A-Za-z][A-Za-z0-9-]*$/.test(hint.tagName || "")) selectors.push(hint.tagName.toLowerCase());
    selectors.push("[data-message-author-role='assistant']", "article", "[role='article']", "main", "body");
    const seen = new Set();
    return selectors.flatMap((selector) => {
      if (!cache?.rootsBySelector?.has(selector)) cache?.rootsBySelector?.set(selector, Array.from(document.querySelectorAll(selector)));
      return cache?.rootsBySelector?.get(selector) || Array.from(document.querySelectorAll(selector));
    }).filter((root) => {
      if (seen.has(root) || !rootText(root, cache).includes(anchor.exact)) return false;
      seen.add(root);
      return true;
    });
  }

  function candidatesInRoot(root, anchor, cache) {
    const text = rootText(root, cache);
    const candidates = [];
    let offset = 0;
    while (offset <= text.length) {
      const index = text.indexOf(anchor.exact, offset);
      if (index < 0) break;
      const prefix = text.slice(Math.max(0, index - anchor.prefix.length), index);
      const suffix = text.slice(index + anchor.exact.length, index + anchor.exact.length + anchor.suffix.length);
      let score = Math.abs(index - Math.max(0, Number(anchor.textStart) || 0));
      if (anchor.prefix && prefix.endsWith(anchor.prefix)) score -= 10000;
      if (anchor.suffix && suffix.startsWith(anchor.suffix)) score -= 10000;
      candidates.push({ root, index, score });
      offset = index + Math.max(1, anchor.exact.length);
    }
    return candidates;
  }

  function exactMatchCount(text, exact) {
    if (!exact) return 0;
    let count = 0;
    let offset = 0;
    while (offset <= text.length) {
      const index = text.indexOf(exact, offset);
      if (index < 0) break;
      count += 1;
      offset = index + Math.max(1, exact.length);
    }
    return count;
  }

  function createRestoreCache() {
    return { rootsBySelector: new Map(), textByRoot: new WeakMap(), nodesByRoot: new WeakMap() };
  }

  function restoreAnchorWithCache(anchor, cache, bodyText) {
    if (!anchor?.exact) return { range: null, matchCount: 0 };
    const candidates = rootsForAnchor(anchor, cache).flatMap((root) => candidatesInRoot(root, anchor, cache));
    const pageMatchCount = exactMatchCount(bodyText, anchor.exact);
    candidates.sort((left, right) => left.score - right.score);
    for (const candidate of candidates) {
      const range = rangeFromOffsets(candidate.root, candidate.index, candidate.index + anchor.exact.length, cache);
      if (range && A.comparableText(range.toString()) === A.comparableText(anchor.exact)) {
        return { range, matchCount: Math.max(1, pageMatchCount) };
      }
    }
    return { range: null, matchCount: pageMatchCount };
  }

  function restoreAnchor(anchor) {
    return restoreAnchorWithCache(anchor, createRestoreCache(), anchorText(document.body));
  }

  function restoreAnchors(items) {
    const cache = createRestoreCache();
    const bodyText = anchorText(document.body);
    return new Map((items || []).map((item) => [item.id, restoreAnchorWithCache(item.anchor, cache, bodyText)]));
  }

  function isVisible(element) {
    if (!element?.isConnected) return false;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0 && rect.width >= 120 && rect.height >= 24;
  }

  function isSearchLike(element) {
    const description = `${element.type || ""} ${element.getAttribute?.("role") || ""} ${element.getAttribute?.("aria-label") || ""} ${element.getAttribute?.("placeholder") || ""}`.toLowerCase();
    return /(^|\s)search(\s|$)|搜索|find/.test(description) || Boolean(element.closest?.("nav,header,[role='navigation']"));
  }

  function isWritable(element) {
    return Boolean(element && !element.disabled && !element.readOnly && isVisible(element) && !isSearchLike(element));
  }

  function dispatchBeforeInput(element, text) {
    try {
      element.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertText", data: text }));
    } catch (_) {
      element.dispatchEvent(new Event("beforeinput", { bubbles: true, cancelable: true }));
    }
  }

  function dispatchInput(element, text) {
    try {
      element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    } catch (_) {
      element.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function insertionWithSpacing(before, payload, after) {
    const prefix = before && !before.endsWith("\n") ? "\n\n" : "";
    const suffix = after && !after.startsWith("\n") ? "\n\n" : "";
    return `${prefix}${payload}${suffix}`;
  }

  function insertValue(element, payload) {
    const beforeValue = String(element.value || "");
    const start = Number.isFinite(element.selectionStart) ? element.selectionStart : beforeValue.length;
    const end = Number.isFinite(element.selectionEnd) ? element.selectionEnd : start;
    const insertionText = insertionWithSpacing(beforeValue.slice(0, start), payload, beforeValue.slice(end));
    const next = beforeValue.slice(0, start) + insertionText + beforeValue.slice(end);
    const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (!setter) return { ok: false, insertionText, beforeText: beforeValue };
    element.focus();
    dispatchBeforeInput(element, insertionText);
    setter.call(element, next);
    dispatchInput(element, insertionText);
    element.dispatchEvent(new Event("change", { bubbles: true }));
    const cursor = start + insertionText.length;
    element.setSelectionRange?.(cursor, cursor);
    return { ok: true, insertionText, beforeText: beforeValue };
  }

  function activeRangeFor(element) {
    const selection = global.getSelection?.();
    if (selection?.rangeCount && element.contains(selection.anchorNode)) return selection.getRangeAt(0);
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    return range;
  }

  function insertEditable(element, payload) {
    const beforeText = nodeText(element);
    const range = activeRangeFor(element);
    const insertionText = insertionWithSpacing(beforeText.slice(0, range.startOffset), payload, "");
    element.focus();
    dispatchBeforeInput(element, insertionText);
    range.deleteContents();
    const fragment = document.createDocumentFragment();
    let lastNode = null;
    insertionText.split("\n").forEach((line, index) => {
      if (index > 0) {
        lastNode = document.createElement("br");
        fragment.appendChild(lastNode);
      }
      if (line) {
        lastNode = document.createTextNode(line);
        fragment.appendChild(lastNode);
      }
    });
    if (!lastNode) {
      lastNode = document.createTextNode("");
      fragment.appendChild(lastNode);
    }
    range.insertNode(fragment);
    range.setStartAfter(lastNode);
    range.collapse(true);
    const selection = global.getSelection?.();
    selection?.removeAllRanges();
    selection?.addRange(range);
    dispatchInput(element, insertionText);
    return { ok: true, insertionText, beforeText };
  }

  function verifyInsertedText({ afterText, payload }) {
    return A.comparableText(afterText).includes(A.comparableText(payload));
  }

  const valueAdapter = {
    id: "generic-value",
    canHandle(element) {
      return isWritable(element) && (element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(element.type)));
    },
    getRoot: (element) => element,
    readText: (element) => String(element.value || ""),
    insertText: insertValue,
    focus: (element) => element.focus(),
    verify: (element, expected) => verifyInsertedText({ afterText: element.value, payload: expected })
  };

  const editableAdapter = {
    id: "generic-contenteditable",
    canHandle(element) {
      return isWritable(element) && (element.isContentEditable || element.getAttribute?.("role") === "textbox");
    },
    getRoot(element) {
      return element.closest?.("[contenteditable='true'],[contenteditable=''],[role='textbox']") || element;
    },
    readText: nodeText,
    insertText: insertEditable,
    focus: (element) => element.focus(),
    verify: (element, expected) => verifyInsertedText({ afterText: nodeText(element), payload: expected })
  };

  const siteAdapter = {
    id: "chatgpt-grok",
    canHandle(element) {
      if (!/(^|\.)(chatgpt\.com|chat\.openai\.com|grok\.com|x\.com)$/i.test(location.hostname)) return false;
      const root = element.closest?.("#prompt-textarea,[data-testid='textbox'],[contenteditable='true'][role='textbox']");
      return Boolean(root && isWritable(root));
    },
    getRoot(element) {
      return element.closest?.("#prompt-textarea,[data-testid='textbox'],[contenteditable='true'][role='textbox']") || element;
    },
    readText(element) {
      const root = this.getRoot(element);
      return "value" in root ? String(root.value || "") : nodeText(root);
    },
    insertText(element, text) {
      const root = this.getRoot(element);
      return "value" in root ? insertValue(root, text) : insertEditable(root, text);
    },
    focus(element) { this.getRoot(element).focus(); },
    verify(element, expected) { return verifyInsertedText({ afterText: this.readText(element), payload: expected }); }
  };

  const EDITOR_ADAPTERS = [siteAdapter, valueAdapter, editableAdapter];

  function findAdapter(element) {
    let candidate = element;
    while (candidate && candidate !== document.documentElement) {
      for (const adapter of EDITOR_ADAPTERS) {
        if (adapter.canHandle(candidate)) return { adapter, root: adapter.getRoot(candidate) };
      }
      candidate = candidate.parentElement;
    }
    return null;
  }

  function editorAtPoint(x, y) {
    return findAdapter(document.elementFromPoint(x, y));
  }

  function likelyEditor() {
    const selectors = [
      "#prompt-textarea", "[data-testid='textbox']", "textarea", "[contenteditable='true'][role='textbox']",
      "[contenteditable='true']", "[role='textbox']", "input[type='text']"
    ];
    for (const selector of selectors) {
      for (const element of document.querySelectorAll(selector)) {
        const found = findAdapter(element);
        if (found) return found;
      }
    }
    return null;
  }

  async function injectAndVerify(found, payload) {
    const { adapter, root } = found;
    const beforeText = adapter.readText(root);
    const result = adapter.insertText(root, payload);
    await Promise.resolve();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await new Promise((resolve) => setTimeout(resolve, 140));
    const afterText = adapter.readText(root);
    return {
      ok: Boolean(result?.ok && verifyInsertedText({ beforeText, afterText, payload, insertionText: result.insertionText })),
      adapterId: adapter.id,
      beforeText,
      afterText,
      insertionText: result?.insertionText || payload
    };
  }

  async function copyTextToClipboard(text) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true };
    } catch (primaryError) {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.setAttribute("aria-hidden", "true");
        textarea.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand("copy");
        textarea.remove();
        return ok ? { ok: true } : { ok: false, error: primaryError };
      } catch (error) {
        return { ok: false, error };
      }
    }
  }

  global.InlineAIAnnotationRuntime = Object.freeze({
    createAnchor, restoreAnchor, restoreAnchors, findReadableRoot, EDITOR_ADAPTERS, findAdapter,
    editorAtPoint, likelyEditor, injectAndVerify, verifyInsertedText, copyTextToClipboard,
    nodeText, isVisible
  });
})(globalThis);

(function exposeInlineAIPerformance(global) {
  "use strict";

  function createLatestThrottle({ delay = 0, callback, setTimer = global.setTimeout, clearTimer = global.clearTimeout }) {
    let timer = null;
    let latest = null;
    return Object.freeze({
      push(value) {
        latest = value;
        if (timer !== null) return;
        timer = setTimer(() => {
          timer = null;
          const valueToProcess = latest;
          latest = null;
          callback(valueToProcess);
        }, delay);
      },
      cancel() {
        if (timer !== null) clearTimer(timer);
        timer = null;
        latest = null;
      },
      pending() { return timer !== null; }
    });
  }

  function createFrameBatcher({ commit, requestFrame = global.requestAnimationFrame, cancelFrame = global.cancelAnimationFrame }) {
    let frame = 0;
    let latest = "";
    function flush() {
      if (!frame && latest === "") return;
      if (frame) cancelFrame(frame);
      frame = 0;
      const value = latest;
      latest = "";
      commit(value);
    }
    return Object.freeze({
      push(value) {
        latest = value;
        if (frame) return;
        frame = requestFrame(() => flush());
      },
      flush,
      cancel() {
        if (frame) cancelFrame(frame);
        frame = 0;
        latest = "";
      },
      pending() { return Boolean(frame); }
    });
  }

  function buildMemoryIndex(memories, isApplicable, hasCards, normalizeTerm) {
    const groups = new Map();
    Object.values(memories || {}).forEach((memory) => {
      if (!isApplicable(memory) || !hasCards(memory)) return;
      const key = memory.termKey || normalizeTerm(memory.term);
      if (!key) return;
      const group = groups.get(key) || { term: memory.term || "", termKey: key, memories: [] };
      group.memories.push(memory);
      groups.set(key, group);
    });
    const candidates = Array.from(groups.values()).filter((group) => group.term)
      .sort((left, right) => right.term.length - left.term.length);
    return Object.freeze({ groups, candidates, hasCandidates: candidates.length > 0 });
  }

  global.InlineAIContentPerformance = Object.freeze({
    createLatestThrottle,
    createFrameBatcher,
    buildMemoryIndex
  });
})(globalThis);

(function exposeInlineAiPanelLayout(global) {
  const MARGIN = 12;
  const CASCADE_OFFSET = 28;

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
  }

  function intersects(left, right) {
    return left.left < right.right && left.right > right.left && left.top < right.bottom && left.bottom > right.top;
  }

  function placePanel({ anchor, width = 560, height = 280, viewport, occupied = [] } = {}) {
    const safeViewport = viewport || { width: 0, height: 0 };
    const panelWidth = Math.min(Math.max(1, width), Math.max(1, safeViewport.width - MARGIN * 2));
    const panelHeight = Math.min(Math.max(1, height), Math.max(1, safeViewport.height - MARGIN * 2));
    const center = (anchor?.left || 0) + (anchor?.width || 0) / 2;
    const initialTop = (anchor?.bottom ?? ((anchor?.top || 0) + (anchor?.height || 0))) + 12;
    let left = clamp(center - panelWidth / 2, MARGIN, safeViewport.width - panelWidth - MARGIN);
    let top = initialTop;
    if (top + panelHeight > safeViewport.height - MARGIN) {
      top = (anchor?.top || 0) - panelHeight - 12;
    }
    top = clamp(top, MARGIN, safeViewport.height - panelHeight - MARGIN);

    for (let index = 0; index <= occupied.length + 8; index += 1) {
      const candidate = {
        left: clamp(left, MARGIN, safeViewport.width - panelWidth - MARGIN),
        top: clamp(top, MARGIN, safeViewport.height - panelHeight - MARGIN),
        width: panelWidth,
        height: panelHeight
      };
      candidate.right = candidate.left + candidate.width;
      candidate.bottom = candidate.top + candidate.height;
      if (!occupied.some((rect) => intersects(candidate, rect))) {
        return candidate;
      }
      left += CASCADE_OFFSET;
      top += CASCADE_OFFSET;
    }

    return {
      left: clamp(left, MARGIN, safeViewport.width - panelWidth - MARGIN),
      top: clamp(top, MARGIN, safeViewport.height - panelHeight - MARGIN),
      width: panelWidth,
      height: panelHeight,
      right: clamp(left, MARGIN, safeViewport.width - panelWidth - MARGIN) + panelWidth,
      bottom: clamp(top, MARGIN, safeViewport.height - panelHeight - MARGIN) + panelHeight
    };
  }

  global.InlineAIPanelLayout = Object.freeze({ placePanel, intersects, MARGIN, CASCADE_OFFSET });
})(globalThis);

(function exposeInlineAIContentUi(global) {
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function annotationIcon() {
    return `<svg class="action-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6.5 4.75h11a1.75 1.75 0 0 1 1.75 1.75v7.25a1.75 1.75 0 0 1-1.75 1.75h-6l-4.75 3v-3H6.5a1.75 1.75 0 0 1-1.75-1.75V6.5A1.75 1.75 0 0 1 6.5 4.75Z"/><path d="M8 9h8M8 12h5"/></svg>`;
  }

  function sendIcon() {
    return `<svg class="action-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 18V6M7.5 10.5 12 6l4.5 4.5"/></svg>`;
  }

  function saveIcon() {
    return `<svg class="save-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m12 3.9 2.48 5.03 5.55.81-4.01 3.91.95 5.53L12 16.57 7.03 19.18l.95-5.53-4.01-3.91 5.55-.81L12 3.9Z"/></svg>`;
  }

  function interactionShell(dialogLabel, options = {}) {
    const instanceId = escapeHtml(options.instanceId || "");
    return `<div class="interaction-stack hidden" data-instance-id="${instanceId}" role="group" aria-label="${escapeHtml(dialogLabel)}">
      <div class="thread-header hidden" data-part="thread-header">
        <button class="quote-chip" type="button" data-action="toggle-answer-collapse" data-testid="quote-chip" data-part="quote-chip" aria-expanded="false" disabled><span class="quote-chip-label"></span><svg class="quote-chip-toggle-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4"/></svg></button>
        <button class="collapsed-thread-close hidden" type="button" data-action="close" data-testid="collapsed-thread-close" data-part="collapsed-thread-close">×</button>
      </div>
      <div class="input-row hidden" data-testid="input-row" data-part="input-row">
        <section class="input-shell" data-testid="composer-surface" data-part="composer-surface"></section>
        <button class="round-action annotate hidden" type="button" data-testid="annotation-action" data-part="annotation-action-surface">${annotationIcon()}</button>
        <button class="round-action send" type="button" data-testid="send-action" data-part="send-action-surface">${sendIcon()}</button>
      </div>
      <div class="interaction-hint error hidden" data-part="composer-error" role="alert" aria-live="assertive"></div>
      <section class="answer-surface response-stack hidden" data-testid="answer-surface" data-part="answer-surface" role="region" aria-live="polite"></section>
    </div>`;
  }

  function composerMarkup(options = {}) {
    return `<textarea class="inlineai-question" data-testid="composer-input" maxlength="${Number(options.maxLength) || 4000}" aria-label="${escapeHtml(options.inputLabel)}" placeholder="${escapeHtml(options.placeholder)}" rows="1" ${options.readOnly ? "readonly aria-readonly=\"true\"" : ""}></textarea>`;
  }

  function responseCardMarkup(options = {}) {
    const latest = options.latest ? " latest" : "";
    const saved = options.saved ? " active" : "";
    const messageData = options.messageId ? ` data-message-id="${escapeHtml(options.messageId)}"` : "";
    const question = `<div class="response-question" title="${escapeHtml(options.query)}">${escapeHtml(options.query)}</div>`;
    const memoryData = options.memoryId ? ` data-memory-id="${escapeHtml(options.memoryId)}"` : "";
    const cardData = options.cardId ? ` data-card-id="${escapeHtml(options.cardId)}"` : "";
    const saveButton = options.showSave
      ? `<button class="response-favourite${saved}" type="button" data-action="${escapeHtml(options.saved ? (options.savedAction || "unsave-answer") : (options.saveAction || "save-answer"))}"${messageData}${memoryData}${cardData} aria-pressed="${options.saved ? "true" : "false"}" title="${escapeHtml(options.saveLabel)}" aria-label="${escapeHtml(options.saveLabel)}" ${options.saveDisabled ? "disabled" : ""}>${saveIcon()}</button>`
      : "";
    return `<article class="response-card${latest}" data-testid="answer-card">
      <div class="response-meta">
        ${question}
        <button class="response-close" type="button" data-action="close" title="${escapeHtml(options.closeLabel)}" aria-label="${escapeHtml(options.closeLabel)}">×</button>
      </div>
      <div class="response-body"><div${messageData} class="response${options.loading ? " streaming" : ""}">${options.responseHtml || ""}</div></div>
      ${saveButton}
    </article>`;
  }

  function shouldCloseInteraction({ open = false, mode = "", collapsed = false, inside = false, now = 0, suppressUntil = 0 } = {}) {
    return Boolean(open && mode !== "annotations" && !collapsed && !inside && now >= suppressUntil);
  }

  function canShowHistoryHint({ annotationOpen = false, panels = [] } = {}) {
    if (annotationOpen) {
      return false;
    }
    return !panels.some((panel) => !panel?.collapsed || Boolean(panel?.streaming));
  }

  global.InlineAIContentUi = Object.freeze({
    interactionShell,
    composerMarkup,
    responseCardMarkup,
    shouldCloseInteraction,
    canShowHistoryHint,
    annotationIcon,
    sendIcon,
    saveIcon
  });
})(globalThis);

(function inlineAiContent() {
  if (globalThis.__INLINEAI_CONTENT_LOADED__ || globalThis.__INLINEAI_CONTENT_LOADING__) {
    return;
  }

  const C = globalThis.InlineAIConstants;
  const A = globalThis.InlineAIAnnotations;
  const AR = globalThis.InlineAIAnnotationRuntime;
  const P = globalThis.InlineAIContentPerformance;
  const L = globalThis.InlineAIPanelLayout;
  const UI = globalThis.InlineAIContentUi;
  const PF = globalThis.InlineAPlatform;
  if (!C || !A || !AR || !P || !L || !UI || !PF || !PF.isAvailable()) {
    console.warn("[喏这里] Missing shared constants.");
    return;
  }
  const platform = PF.current();

  globalThis.__INLINEAI_CONTENT_LOADING__ = true;

  const {
    STORAGE_KEYS,
    MESSAGE_TYPES,
    CSS,
    LIMITS,
    mergeSettings,
    normalizeMemoryCards,
    getThemePreset,
    getEffectiveLanguage,
    t,
    isDefaultPromptQuestion,
    selectionActionForGesture
  } = C;

  const ROOT_ID = "inlineai-shadow-host";
  const STYLE_ID = "inlineai-page-highlight-style";
  const MEMORY_ID_ATTR = "data-inlineai-memory-id";
  const CARD_ID_ATTR = "data-inlineai-card-id";
  const TERM_KEY_ATTR = CSS.highlightAttribute;
  const MEMORY_SELECTOR = `mark.${CSS.highlightClass}, mark.${CSS.localHighlightClass}`;
  const LONG_PRESS_MS = 430;

  let uiMountRoot = null;

  let settings = mergeSettings();
  let memories = {};
  let host = null;
  let shadow = null;
  let bubble = null;
  let panel = null;
  let panelLayer = null;
  let interactionStack = null;
  let answerSurface = null;
  let composerSurface = null;
  let threadHeader = null;
  let quoteChip = null;
  let collapsedThreadClose = null;
  let inputRow = null;
  let annotationActionSurface = null;
  let sendActionSurface = null;
  let composerError = null;
  let toast = null;
  let historyHint = null;
  let historyHintLine = null;
  let selectionState = null;
  let panelState = null;
  let activePort = null;
  let activePanelId = "";
  let panelZIndex = 10;
  const interactionPanels = new Map();
  let hoverHintTimer = null;
  let hoverHintHideTimer = null;
  let hoverHintState = null;
  let bubblePressState = null;
  let dragState = null;
  let resizeState = null;
  let suppressPanelHeaderClick = false;
  let suppressOutsideCloseUntil = 0;
  let annotationPanelState = { collapsed: false, editingAnnotationId: "" };
  let annotationBatches = {};
  let activeAnnotationBatches = {};
  let activeAnnotationBatch = null;
  let annotationRanges = new Map();
  let annotationRectCache = [];
  let annotationBasket = null;
  let morphGhost = null;
  let morphAnimation = null;
  let annotationHighlightLayer = null;
  let editorDropTarget = null;
  let annotationBasketTimer = null;
  let annotationBasketCompactTimer = null;
  let annotationBasketExpandedUntil = 0;
  let lastLocalAnnotationWrite = null;
  let annotationFrame = 0;
  let annotationMutationTimer = null;
  let annotationObserver = null;
  let annotationResizeObserver = null;
  let annotationInteraction = null;
  let annotationDropEditor = null;
  let annotationViewportListenersBound = false;
  let annotationDragListenersBound = false;
  let annotationPasteListenersBound = false;
  let lastKnownHref = hostPageIdentity();
  let pendingPasteSignal = null;
  let memoryIndex = { candidates: [], hasCandidates: false };
  let hoverListenerBound = false;
  let dragMoveBound = false;
  let annotationReloadTimer = null;
  let fullUiReady = false;
  const hoverThrottle = P.createLatestThrottle({
    delay: 110,
    callback: (point) => updateHistoryHint(point)
  });

  init().catch((error) => {
    console.warn("[喏这里] Init failed:", error);
    globalThis.__INLINEAI_CONTENT_LOADING__ = false;
  });

  async function init() {
    const stored = await platform.storage.get([
      STORAGE_KEYS.settings, STORAGE_KEYS.memories,
      STORAGE_KEYS.annotationBatches, STORAGE_KEYS.activeAnnotationBatches
    ]);
    settings = mergeSettings(stored[STORAGE_KEYS.settings]);
    memories = normalizeMemoryCards(stored[STORAGE_KEYS.memories] || {});
    annotationBatches = stored[STORAGE_KEYS.annotationBatches] || {};
    activeAnnotationBatches = stored[STORAGE_KEYS.activeAnnotationBatches] || {};
    rebuildMemoryIndex();

    globalThis.__INLINEAI_CONTENT_LOADED__ = true;
    globalThis.__INLINEAI_CONTENT_LOADING__ = false;

    createShadowUi();
    injectMemoryStyle();
    bindEvents();
    platform.navigation.openOnboarding().catch(() => {});
    await loadActiveAnnotationBatch();
  }

  function createShadowUi() {
    host = document.getElementById(ROOT_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = ROOT_ID;
      host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
      (uiMountRoot || document.documentElement).appendChild(host);
    }
    shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { --iai-accent: #2563eb; --iai-accent-rgb: 37, 99, 235; font-family: ui-sans-serif, system-ui, sans-serif; }
        .hidden { display: none !important; }
        #bubble { position:fixed; width:16px; height:16px; border:2px solid rgba(255,253,247,.92); border-radius:50%; background:var(--iai-accent); color:transparent; cursor:pointer; box-shadow:0 0 0 5px rgba(var(--iai-accent-rgb),.16),0 8px 18px rgba(61,50,42,.22); pointer-events:auto; }
        #toast { position:fixed; right:16px; bottom:16px; max-width:min(360px,calc(100vw - 32px)); padding:10px 12px; border-radius:10px; background:#1f2937; color:#fff; pointer-events:auto; }
      </style>
      <button id="bubble" class="hidden" type="button" title="${escapeHtml(bubbleActionLabel())}" aria-label="${escapeHtml(bubbleActionLabel())}"></button>
      <div id="toast" class="hidden"></div>
    `;
    bubble = shadow.getElementById("bubble");
    toast = shadow.getElementById("toast");
    applyThemeVars();
    updateLocalizedShellLabels();
  }

  function ensureFullUi() {
    if (fullUiReady) return;
    const bubbleState = bubble && {
      hidden: bubble.classList.contains("hidden"),
      left: bubble.style.left,
      top: bubble.style.top,
      title: bubble.title,
      label: bubble.getAttribute("aria-label")
    };
    host = document.getElementById(ROOT_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = ROOT_ID;
      host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
      (uiMountRoot || document.documentElement).appendChild(host);
    }

    shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host {
          color-scheme: light;
          --iai-panel-x: 16px;
          --iai-ink: #1f2937;
          --iai-muted: #667085;
          --iai-line: rgba(31, 41, 55, 0.12);
          --iai-paper: #ffffff;
          --iai-wash: #f6f8fb;
          --iai-interaction-ink: #28231f;
          --iai-interaction-muted: #7a736c;
          --iai-interaction-line: rgba(48, 42, 37, 0.12);
          --iai-interaction-paper: rgba(255, 255, 255, 0.985);
          --iai-interaction-shadow: 0 18px 48px rgba(43, 35, 29, 0.13), 0 3px 12px rgba(43, 35, 29, 0.07);
          --iai-accent: #2563eb;
          --iai-accent-strong: #1d4ed8;
          --iai-accent-rgb: 37, 99, 235;
          --iai-accent-soft: rgba(37, 99, 235, 0.14);
          --iai-orange: #f97316;
          --iai-blue: #dbeafe;
          --iai-warn: #b42318;
          --iai-shadow: 0 20px 56px rgba(15, 23, 42, 0.16), 0 3px 12px rgba(15, 23, 42, 0.1);
          font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        * { box-sizing: border-box; }
        .hidden { display: none !important; }
        #bubble {
          position: fixed;
          width: 16px;
          height: 16px;
          border: 2px solid rgba(255, 253, 247, 0.92);
          border-radius: 50%;
          background: var(--iai-accent);
          color: transparent;
          cursor: pointer;
          box-shadow: 0 0 0 5px rgba(var(--iai-accent-rgb), 0.16), 0 8px 18px rgba(61, 50, 42, 0.22);
          pointer-events: auto;
          transform-origin: center;
          animation: dot-rise 150ms ease-out;
          transition: width 180ms ease, border-radius 180ms ease, transform 130ms ease, box-shadow 130ms ease;
        }
        #bubble:hover,
        #bubble:focus-visible {
          outline: 2px solid rgba(var(--iai-accent-rgb), 0.26);
          outline-offset: 3px;
          transform: translateY(-1px) scale(1.12);
        }
        #bubble.press-hold {
          width: 18px;
          height: 18px;
          border-radius: 999px;
          background: var(--iai-accent);
          border-color: rgba(255, 253, 247, 0.95);
          transform: translateY(-2px) scale(1.24);
        }
        #bubble.press-hold::before {
          content: "";
          position: absolute;
          inset: -8px;
          border: 2px solid rgba(var(--iai-accent-rgb), 0.18);
          border-radius: 50%;
          animation: dot-hold 430ms linear forwards;
        }
        #bubble.press-hold::after {
          content: none;
        }
        #morph-ghost {
          position: fixed;
          z-index: 200;
          display: block;
          border: 1px solid rgba(var(--iai-accent-rgb), 0.22);
          border-radius: 999px;
          background: var(--iai-interaction-paper);
          box-shadow: var(--iai-interaction-shadow);
          pointer-events: none;
          transform-origin: center;
        }
        #morph-ghost.answer { border-radius: 26px; }
        #morph-ghost.composer { border-radius: 999px; }
        #morph-ghost.drawer {
          border-radius: 18px;
          background: var(--iai-paper);
          box-shadow: var(--iai-shadow);
        }
        .morph-pending { visibility: hidden !important; }
        .interaction-stack.morph-reveal > * { animation: morph-content-in 130ms ease-out both; }
        @keyframes morph-content-in {
          from { opacity: 0; transform: translateY(4px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes dot-rise {
          from { opacity: 0; transform: translate(4px, 5px) scale(0.55); }
          to { opacity: 1; transform: translate(0, 0) scale(1); }
        }
        @keyframes dot-hold {
          from { transform: scale(0.65); opacity: 0.35; }
          to { transform: scale(1.2); opacity: 0.9; }
        }
        .surface {
          position: fixed;
          display: grid;
          grid-template-rows: auto minmax(0, 1fr);
          width: min(540px, calc(100vw - 24px));
          min-width: min(320px, calc(100vw - 24px));
          min-height: 120px;
          max-height: min(680px, calc(100vh - 24px));
          border: 1px solid var(--iai-line);
          border-radius: 8px;
          background: linear-gradient(180deg, #ffffff 0%, var(--iai-wash) 100%);
          background-color: var(--iai-paper);
          box-shadow: var(--iai-shadow);
          overflow: hidden;
          pointer-events: auto;
        }
        .interaction-stack {
          position: fixed;
          display: grid;
          width: min(560px, calc(100vw - 24px));
          min-width: min(320px, calc(100vw - 24px));
          max-height: calc(100vh - 24px);
          color: var(--iai-interaction-ink);
          pointer-events: none;
        }
        .interaction-stack > * { pointer-events: auto; }
        .thread-header {
          display: inline-flex;
          align-items: center;
          justify-self: start;
          gap: 6px;
          max-width: 100%;
          margin: 0 0 10px;
        }
        .quote-chip {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          max-width: 100%;
          border: 1px solid rgba(var(--iai-accent-rgb), 0.18);
          border-radius: 999px;
          padding: 6px 10px;
          overflow: hidden;
          color: var(--iai-interaction-muted);
          background: rgba(255, 255, 255, 0.9);
          box-shadow: 0 5px 14px rgba(43, 35, 29, 0.05);
          font: 600 12px/1.2 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          text-overflow: ellipsis;
          white-space: nowrap;
          cursor: grab;
          transition: background 120ms ease, border-color 120ms ease, box-shadow 120ms ease;
        }
        .quote-chip-label { overflow: hidden; text-overflow: ellipsis; }
        .quote-chip::before {
          content: "";
          width: 6px;
          height: 6px;
          flex: 0 0 auto;
          border-radius: 50%;
          background: var(--iai-accent);
        }
        .quote-chip-toggle-icon {
          width: 14px;
          height: 14px;
          flex: 0 0 auto;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.8;
          stroke-linecap: round;
          stroke-linejoin: round;
          transition: transform 140ms ease;
        }
        .quote-chip:hover:not(:disabled),
        .quote-chip:focus-visible:not(:disabled) {
          outline: none;
          border-color: var(--iai-accent-border, rgba(var(--iai-accent-rgb), 0.34));
          background: var(--iai-accent-soft);
          box-shadow: 0 0 0 3px var(--iai-accent-soft), 0 5px 14px rgba(43, 35, 29, 0.05);
        }
        .quote-chip:active:not(:disabled) { cursor: grabbing; }
        .quote-chip:disabled { cursor: default; }
        .quote-chip:disabled .quote-chip-toggle-icon { display: none; }
        .collapsed-thread-close {
          display: inline-flex;
          width: 28px;
          height: 28px;
          align-items: center;
          justify-content: center;
          border: 0;
          padding: 0;
          color: var(--iai-interaction-muted);
          background: transparent;
          cursor: pointer;
          font: 20px/1 ui-sans-serif, system-ui, sans-serif;
        }
        .collapsed-thread-close:hover,
        .collapsed-thread-close:focus-visible { outline: none; color: var(--iai-accent-strong); }
        .input-row {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 44px 44px;
          gap: 8px;
          align-items: start;
        }
        .input-row.send-only { grid-template-columns: minmax(0, 1fr) 44px; }
        .input-shell {
          width: 100%;
          min-height: 44px;
          border: 1px solid rgba(48, 42, 37, 0.13);
          border-radius: 999px;
          padding: 6px 14px;
          background: var(--iai-interaction-paper);
          box-shadow: var(--iai-interaction-shadow);
          transition: border-color 140ms ease, box-shadow 140ms ease;
        }
        .input-shell:focus-within {
          border-color: var(--iai-accent-border, rgba(var(--iai-accent-rgb), 0.34));
          box-shadow: 0 0 0 3px var(--iai-accent-soft), var(--iai-interaction-shadow);
        }
        .input-shell textarea {
          width: 100%;
          min-height: 30px;
          height: 30px;
          max-height: 96px;
          border: 0;
          outline: 0;
          padding: 5px 0 3px;
          resize: none;
          overflow: auto;
          background: transparent;
          box-shadow: none;
          color: var(--iai-interaction-ink);
          font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        .input-shell textarea::placeholder { color: #aaa49d; }
        .round-action {
          display: grid;
          width: 44px;
          height: 44px;
          min-height: 44px;
          place-items: center;
          border: 1px solid var(--iai-interaction-line);
          border-radius: 999px;
          padding: 0;
          cursor: pointer;
          box-shadow: 0 7px 18px rgba(43, 35, 29, 0.09);
          transition: transform 120ms ease, background 120ms ease, border-color 120ms ease, box-shadow 120ms ease;
        }
        .round-action.annotate {
          color: var(--iai-accent-strong);
          border-color: var(--iai-accent-border, rgba(var(--iai-accent-rgb), 0.26));
          background: var(--iai-interaction-paper);
        }
        .round-action.send {
          color: var(--iai-accent-foreground, #fff);
          border-color: var(--iai-accent-border, rgba(var(--iai-accent-rgb), 0.62));
          background: var(--iai-accent);
        }
        .round-action:hover,
        .round-action:focus-visible { outline: none; transform: translateY(-1px); }
        .round-action:focus-visible { box-shadow: 0 0 0 3px var(--iai-accent-soft), 0 7px 18px rgba(43, 35, 29, 0.09); }
        .round-action.annotate:hover { background: var(--iai-accent-soft); }
        .round-action.send:hover { background: var(--iai-accent-strong); }
        .round-action:active { transform: scale(0.97); }
        .round-action:disabled { cursor: wait; }
        .input-shell textarea[readonly] { cursor: default; }
        .action-icon {
          width: 18px;
          height: 18px;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.8;
          stroke-linecap: round;
          stroke-linejoin: round;
        }
        .interaction-hint {
          min-height: 22px;
          margin: 0;
          padding: 8px 2px 0;
          color: var(--iai-interaction-muted);
          font: 600 12px/1.4 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        .interaction-hint.error { color: var(--iai-warn); }
        .response-stack {
          position: relative;
          display: grid;
          gap: 10px;
          width: 100%;
          max-height: min(520px, calc(100vh - 108px));
          margin-top: 12px;
          padding: 0;
          overflow: auto;
        }
        .response-card {
          --card-radius: 26px;
          --corner-icon-size: 16px;
          --corner-control-inset: calc(var(--card-radius) - (var(--corner-icon-size) / 2));
          position: relative;
          display: block;
          min-width: 0;
          border: 1px solid rgba(48, 42, 37, 0.09);
          border-radius: var(--card-radius);
          padding: 18px 34px 22px 20px;
          background: var(--iai-interaction-paper);
          box-shadow: 0 2px 10px rgba(43, 35, 29, 0.035);
          animation: response-card-in 180ms ease-out;
        }
        @keyframes response-card-in {
          from { transform: translateY(6px); }
          to { transform: translateY(0); }
        }
        .response-meta { display: block; margin-bottom: 10px; color: var(--iai-accent-strong); }
        .response-question {
          display: block;
          width: 100%;
          min-width: 0;
          overflow: hidden;
          border: 0;
          padding: 0 18px 0 0;
          color: var(--iai-accent-strong);
          background: transparent;
          cursor: default;
          font: 650 14px/1.72 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          text-align: left;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .response-close,
        .response-favourite {
          position: absolute;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: var(--corner-icon-size);
          height: var(--corner-icon-size);
          margin: 0;
          border: 0;
          padding: 0;
          color: var(--iai-interaction-muted);
          background: transparent;
          box-shadow: none;
          cursor: pointer;
          transition: color 120ms ease, transform 120ms ease;
        }
        .response-close { top: var(--corner-control-inset); right: var(--corner-control-inset); font-size: 18px; line-height: 1; }
        .response-favourite { right: var(--corner-control-inset); bottom: var(--corner-control-inset); }
        .response-close:hover,
        .response-close:focus-visible,
        .response-favourite:hover,
        .response-favourite:focus-visible { outline: none; color: var(--iai-accent-strong); transform: scale(1.08); }
        .response-favourite.active { color: var(--iai-accent); }
        .response-favourite:disabled { cursor: wait; }
        .save-icon { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linejoin: round; }
        .response-body { min-height: 28px; color: var(--iai-interaction-ink); font: 14px/1.68 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; }
        .response-card .response { border: 0; padding: 0; background: transparent; color: inherit; font: inherit; }
        .response-card .response pre { max-width: 100%; }
        .response-card .response.streaming::after {
          content: "";
          display: inline-block;
          width: 2px;
          height: 1em;
          margin-left: 3px;
          vertical-align: -0.12em;
          background: var(--iai-accent);
          animation: response-caret 800ms steps(1, end) infinite;
        }
        @keyframes response-caret { 50% { opacity: 0; } }
        .interaction-stack.answer-collapsed > :not(.thread-header) { display: none !important; }
        .interaction-stack.answer-collapsed .thread-header { margin-bottom: 0; }
        .interaction-stack.answer-collapsed .quote-chip-toggle-icon { transform: rotate(180deg); }
        .surface.collapsed {
          width: auto !important;
          min-width: 150px;
          height: auto !important;
          min-height: 0;
          grid-template-rows: auto;
        }
        .surface.collapsed .surface-body,
        .surface.collapsed .resize-handle {
          display: none;
        }
        .surface-header {
          display: grid;
          grid-template-columns: 1fr auto;
          gap: 8px;
          align-items: center;
          border-bottom: 1px solid var(--iai-line);
          min-height: 44px;
          padding: 8px var(--iai-panel-x);
          cursor: grab;
          user-select: none;
        }
        .surface-header:active { cursor: grabbing; }
        .eyebrow {
          display: block;
          margin-bottom: 3px;
          color: var(--iai-accent-strong);
          font: 700 11px/1.2 ui-sans-serif, system-ui, sans-serif;
        }
        .term-title {
          max-width: min(430px, calc(100vw - 112px));
          margin: 0;
          color: var(--iai-ink);
          font: 650 16px/1.3 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .header-actions,
        .actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          align-items: center;
        }
        .surface-body {
          display: grid;
          gap: 12px;
          max-height: calc(min(680px, 100vh - 24px) - 56px);
          overflow: auto;
          padding: 14px var(--iai-panel-x) 16px;
        }
        .button,
        .icon-button,
        .scope-select {
          border: 1px solid rgba(31, 41, 55, 0.14);
          border-radius: 8px;
          background: rgba(255, 255, 255, 0.84);
          color: var(--iai-ink);
          cursor: pointer;
          font: 650 13px/1 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0;
          transition: background 140ms ease, border-color 140ms ease, box-shadow 140ms ease, color 140ms ease, transform 140ms ease;
        }
        .button {
          min-height: 34px;
          padding: 8px 12px;
        }
        .button.primary {
          border-color: rgba(var(--iai-accent-rgb), 0.34);
          background: var(--iai-accent);
          color: white;
        }
        .button.danger { color: var(--iai-warn); }
        .button:hover,
        .button:focus-visible,
        .icon-button:hover,
        .icon-button:focus-visible {
          outline: none;
          border-color: rgba(var(--iai-accent-rgb), 0.28);
          box-shadow: 0 8px 20px rgba(15, 23, 42, 0.12);
          transform: translateY(-1px);
        }
        .button.primary:hover,
        .button.primary:focus-visible {
          background: var(--iai-accent-strong);
        }
        .icon-button {
          display: grid;
          place-items: center;
          width: 28px;
          height: 28px;
          border-color: transparent;
          background: transparent;
          color: var(--iai-muted);
          font-size: 20px;
          line-height: 1;
        }
        .scope-select {
          min-height: 34px;
          padding: 0 8px;
        }
        textarea {
          width: 100%;
          min-height: 24px;
          max-height: 60px;
          resize: none;
          overflow: auto;
          border: 0;
          border-radius: 0;
          padding: 4px 0;
          background: transparent;
          color: var(--iai-ink);
          font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0;
        }
        textarea::placeholder {
          color: #8a94a6;
        }
        textarea:focus { outline: none; }
        .response {
          border: 1px solid var(--iai-line);
          border-radius: 8px;
          padding: 12px;
          background: #ffffff;
          color: var(--iai-ink);
          font: 14px/1.7 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0;
          overflow-wrap: anywhere;
        }
        .more-wrap {
          position: relative;
        }
        .more-menu {
          position: absolute;
          right: 0;
          bottom: calc(100% + 6px);
          display: grid;
          gap: 6px;
          min-width: 176px;
          border: 1px solid var(--iai-line);
          border-radius: 8px;
          padding: 8px;
          background: var(--iai-paper);
          box-shadow: 0 12px 28px rgba(23, 23, 23, 0.16);
          z-index: 2;
        }
        .response:empty::before {
          content: var(--iai-waiting-text);
          color: var(--iai-muted);
        }
        .response p { margin: 0 0 9px; }
        .response p:last-child { margin-bottom: 0; }
        .response ul { margin: 6px 0 10px 18px; padding: 0; }
        .response li { margin: 4px 0; }
        .response code {
          border-radius: 5px;
          padding: 1px 4px;
          background: rgba(23, 23, 23, 0.08);
          font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        }
        .response pre {
          margin: 8px 0;
          overflow: auto;
          border-radius: 8px;
          padding: 9px;
          background: #111827;
          color: #f9fafb;
        }
        .notice {
          border-left: 3px solid var(--iai-accent);
          padding: 8px 10px;
          background: rgba(var(--iai-accent-rgb), 0.08);
          color: var(--iai-muted);
          font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        .error {
          border-left-color: var(--iai-warn);
          background: rgba(180, 35, 24, 0.08);
          color: #7a271a;
        }
        .resize-handle {
          position: absolute;
          width: 16px;
          height: 16px;
          pointer-events: auto;
        }
        .resize-handle[data-resize="nw"] { left: 0; top: 0; cursor: nwse-resize; }
        .resize-handle[data-resize="ne"] { right: 0; top: 0; cursor: nesw-resize; }
        .resize-handle[data-resize="sw"] { left: 0; bottom: 0; cursor: nesw-resize; }
        .resize-handle[data-resize="se"] { right: 0; bottom: 0; cursor: nwse-resize; }
        #toast {
          position: fixed;
          right: 16px;
          bottom: 16px;
          max-width: min(320px, calc(100vw - 32px));
          border: 1px solid rgba(var(--iai-accent-rgb), 0.25);
          border-radius: 8px;
          padding: 10px 12px;
          background: var(--iai-paper);
          box-shadow: 0 12px 32px rgba(23, 23, 23, 0.18);
          color: var(--iai-ink);
          font: 13px/1.35 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          pointer-events: none;
        }
        #history-hint-line {
          position: fixed;
          height: 2px;
          min-width: 12px;
          border-radius: 999px;
          background-image: repeating-linear-gradient(90deg, rgba(94, 94, 94, 0.62) 0 2px, transparent 2px 6px);
          pointer-events: none;
        }
        #history-hint {
          position: fixed;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          max-width: min(160px, calc(100vw - 24px));
          border: 1px solid rgba(var(--iai-accent-rgb), 0.26);
          border-radius: 999px;
          padding: 5px 9px;
          background: var(--iai-paper);
          color: var(--iai-ink);
          box-shadow: 0 10px 26px rgba(23, 23, 23, 0.14);
          cursor: pointer;
          pointer-events: auto;
          font: 650 12px/1.2 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0;
        }
        #history-hint::before {
          content: "";
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: var(--iai-accent);
          margin-right: 6px;
          flex: 0 0 auto;
        }
        #history-hint span {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        #history-hint:hover,
        #history-hint:focus-visible {
          outline: 3px solid rgba(var(--iai-accent-rgb), 0.18);
          outline-offset: 2px;
        }
        #annotation-highlight-layer,
        #editor-drop-target {
          position: fixed;
          inset: 0;
          pointer-events: none;
        }
        .annotation-highlight {
          position: fixed;
          border-radius: 3px;
          background: rgba(var(--iai-accent-rgb), 0.2);
          box-shadow: inset 0 -2px 0 rgba(var(--iai-accent-rgb), 0.58);
          pointer-events: none;
        }
        #annotation-basket {
          position: fixed;
          right: 16px;
          bottom: 16px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 0;
          max-width: min(390px, calc(100vw - 32px));
          min-width: 44px;
          height: 40px;
          border: 0;
          border-radius: 999px;
          padding: 0 15px;
          overflow: hidden;
          background: var(--iai-accent-strong);
          color: #fff;
          box-shadow: 0 12px 26px var(--iai-accent-shadow, rgba(71, 43, 28, 0.18));
          cursor: grab;
          pointer-events: auto;
          font: 750 13px/1 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          white-space: nowrap;
          transform-origin: right center;
          transition:
            width 300ms cubic-bezier(.2, .8, .2, 1),
            min-width 300ms cubic-bezier(.2, .8, .2, 1),
            height 300ms cubic-bezier(.2, .8, .2, 1),
            padding 300ms cubic-bezier(.2, .8, .2, 1),
            border-radius 300ms cubic-bezier(.2, .8, .2, 1),
            transform 300ms cubic-bezier(.2, .8, .2, 1),
            opacity 180ms ease,
            box-shadow 300ms ease;
        }
        #annotation-basket:hover {
          box-shadow: 0 15px 34px rgba(15, 23, 42, 0.28), 0 3px 9px rgba(var(--iai-accent-rgb), 0.26);
          transform: translateY(-1px);
        }
        .annotation-basket-count,
        .annotation-basket-label,
        .annotation-basket-check {
          display: inline-block;
          flex: 0 0 auto;
        }
        .annotation-basket-label {
          max-width: 250px;
          margin-left: 4px;
          overflow: hidden;
          opacity: 1;
          transform: translateX(0);
          transition: max-width 180ms ease, margin-left 180ms ease, opacity 130ms ease, transform 180ms ease;
        }
        .annotation-basket-check {
          margin-left: 7px;
          color: #fff;
          font-size: 14px;
        }
        #annotation-basket.compacting { animation: annotation-basket-pre-collapse 200ms ease both; }
        #annotation-basket.compacting .annotation-basket-label,
        #annotation-basket.compact .annotation-basket-label {
          max-width: 0;
          margin-left: 0;
          opacity: 0;
          transform: translateX(8px);
        }
        #annotation-basket.compact {
          width: 40px;
          min-width: 40px;
          height: 40px;
          padding: 0;
          border-radius: 50%;
          font-size: 14px;
          animation: annotation-basket-settle 300ms cubic-bezier(.2, .8, .2, 1);
        }
        #annotation-basket.copied {
          padding-inline: 15px;
        }
        #annotation-basket.copied .annotation-basket-label {
          margin-left: 0;
        }
        #annotation-basket.dragging { cursor: grabbing; transform: scale(0.96); opacity: 0.72; }
        #annotation-basket:focus-visible { outline: 3px solid rgba(var(--iai-accent-rgb), 0.32); outline-offset: 3px; }
        @keyframes annotation-basket-pre-collapse {
          0% { transform: scale(1); }
          55% { transform: scale(1.025); }
          100% { transform: scale(0.985); }
        }
        @keyframes annotation-basket-settle {
          0% { transform: scale(0.96); }
          70% { transform: scale(1.045); }
          100% { transform: scale(1); }
        }
        #editor-drop-target {
          inset: auto;
          z-index: 3;
          display: flex;
          align-items: flex-end;
          justify-content: center;
          border: 3px solid var(--iai-accent);
          border-radius: 12px;
          background: rgba(var(--iai-accent-rgb), 0.08);
          box-shadow: 0 0 0 5px rgba(var(--iai-accent-rgb), 0.12);
        }
        #editor-drop-target span {
          margin: 0 0 8px;
          border-radius: 999px;
          padding: 6px 10px;
          background: var(--iai-accent-strong);
          color: white;
          font: 700 12px/1.2 ui-sans-serif, system-ui, sans-serif;
        }
        .annotation-list { display: grid; gap: 12px; }
        .annotation-card { position: relative; border: 1px solid var(--iai-line); border-radius: 12px; padding: 14px 42px 14px 14px; background: rgba(255,255,255,.72); }
        .annotation-delete { position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; border: 0; border-radius: 50%; background: transparent; color: var(--iai-muted); font: 400 20px/1 ui-serif, Georgia, serif; cursor: pointer; }
        .annotation-delete:hover { background: rgba(var(--iai-accent-rgb),.08); color: var(--iai-accent-strong); }
        .annotation-delete:focus-visible { outline: 2px solid rgba(var(--iai-accent-rgb),.32); outline-offset: 1px; }
        .annotation-quote { margin: 0 0 11px; border-left: 2px solid rgba(var(--iai-accent-rgb),.28); padding-left: 10px; color: #9a9489; font: 13px/1.65 ui-serif, Georgia, "Songti SC", serif; white-space: pre-wrap; }
        .annotation-quote strong { color: var(--iai-accent-strong); font-weight: 750; }
        .annotation-location-note { display: block; margin-top: 5px; color: #a34f3d; font: 600 11px/1.4 ui-sans-serif, system-ui, sans-serif; }
        .annotation-note-button { display: block; width: 100%; margin: 0; border: 0; border-radius: 8px; padding: 7px 8px; background: transparent; color: var(--iai-ink); text-align: left; font: 600 14px/1.55 ui-sans-serif, system-ui, sans-serif; white-space: pre-wrap; cursor: text; }
        .annotation-note-button:hover { background: rgba(var(--iai-accent-rgb),.06); }
        .annotation-note-button:focus-visible { outline: 2px solid rgba(var(--iai-accent-rgb),.3); outline-offset: 1px; }
        .annotation-edit-area { width: 100%; min-height: 72px; margin: 0; border: 1px solid rgba(var(--iai-accent-rgb),.36); border-radius: 8px; padding: 8px; color: var(--iai-ink); background: rgba(255,255,255,.88); font: 600 14px/1.55 ui-sans-serif, system-ui, sans-serif; resize: vertical; }
        .annotation-footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
        .annotation-panel .term-title {
          display: inline-flex;
          width: fit-content;
          max-width: min(430px, calc(100vw - 112px));
          min-height: 30px;
          align-items: center;
          border-radius: 999px;
          padding: 6px 11px;
          background: var(--iai-accent-strong);
          color: #fff;
          font-size: 14px;
          font-weight: 750;
        }
        .annotation-panel .annotation-footer .button.primary {
          flex: none;
          align-self: center;
          height: 36px;
          min-height: 36px;
          border: 0;
          border-radius: 999px;
          padding: 0 16px;
          line-height: 36px;
          white-space: nowrap;
          background: var(--iai-accent-strong);
          box-shadow: 0 7px 18px rgba(var(--iai-accent-rgb), 0.2);
        }
        .annotation-panel .annotation-footer .button.primary:hover,
        .annotation-panel .annotation-footer .button.primary:focus-visible {
          box-shadow: 0 9px 22px rgba(var(--iai-accent-rgb), 0.27);
        }
        .annotation-action { color: var(--iai-accent-strong); border-color: rgba(var(--iai-accent-rgb), .32); }
        .annotation-drawer {
          top: 16px !important;
          right: 16px !important;
          bottom: 16px !important;
          left: auto !important;
          width: min(408px, calc(100vw - 32px)) !important;
          min-width: 0 !important;
          height: auto !important;
          min-height: 0;
          max-height: none;
          border-radius: 18px;
        }
        .annotation-drawer .surface-header { cursor: default; }
        .annotation-drawer .resize-handle { display: none; }
        @media (max-width: 520px) {
          .surface { width: calc(100vw - 18px); }
          .interaction-stack { width: calc(100vw - 18px); min-width: 0; }
          .annotation-drawer {
            top: 12px !important;
            right: 12px !important;
            bottom: 12px !important;
            width: calc(100vw - 24px) !important;
          }
          .term-title { max-width: calc(100vw - 120px); font-size: 16px; }
          .surface-body { padding: 10px; }
          .input-row { grid-template-columns: minmax(0, 1fr) 44px 44px; }
          .input-row.send-only { grid-template-columns: minmax(0, 1fr) 44px; }
        }
        @media (prefers-reduced-motion: reduce) {
          #annotation-basket,
          .annotation-basket-label {
            animation: none !important;
            transition-duration: 1ms !important;
          }
          #annotation-basket.compacting { transform: none; }
          .round-action,
          .response-card,
          .response-close,
          .response-favourite,
          .interaction-stack.morph-reveal > * { transition-duration: 1ms !important; animation-duration: 1ms !important; }
        }
      </style>
      <button id="bubble" class="hidden" type="button" title="${escapeHtml(bubbleActionLabel())}" aria-label="${escapeHtml(bubbleActionLabel())}"></button>
      <div id="history-hint-line" class="hidden"></div>
      <button id="history-hint" class="hidden" type="button" data-action="open-hover-memory" title="${escapeHtml(t("content.historyHintTitle", currentLanguage()))}" aria-label="${escapeHtml(t("content.historyHintTitle", currentLanguage()))}"></button>
      <div id="annotation-highlight-layer" aria-hidden="true"></div>
      <div id="editor-drop-target" class="hidden" aria-hidden="true"><span></span></div>
      <button id="annotation-basket" class="hidden" draggable="true" type="button" data-action="open-annotation-basket" aria-live="polite"></button>
      <div id="interaction-layer" aria-live="off"></div>
      <div id="morph-ghost" class="hidden" aria-hidden="true"></div>
      <section id="panel" class="surface hidden" role="dialog" aria-modal="false" aria-label="${escapeHtml(t("app.dialogLabel", currentLanguage()))}"></section>
      <div id="toast" class="hidden"></div>
    `;

    bubble = shadow.getElementById("bubble");
    panel = shadow.getElementById("panel");
    panelLayer = shadow.getElementById("interaction-layer");
    interactionStack = null;
    answerSurface = null;
    composerSurface = null;
    threadHeader = null;
    quoteChip = null;
    collapsedThreadClose = null;
    inputRow = null;
    annotationActionSurface = null;
    sendActionSurface = null;
    composerError = null;
    toast = shadow.getElementById("toast");
    historyHint = shadow.getElementById("history-hint");
    historyHintLine = shadow.getElementById("history-hint-line");
    annotationBasket = shadow.getElementById("annotation-basket");
    morphGhost = shadow.getElementById("morph-ghost");
    annotationHighlightLayer = shadow.getElementById("annotation-highlight-layer");
    editorDropTarget = shadow.getElementById("editor-drop-target");
    fullUiReady = true;
    if (bubbleState) {
      bubble.classList.toggle("hidden", bubbleState.hidden);
      bubble.style.left = bubbleState.left;
      bubble.style.top = bubbleState.top;
      bubble.title = bubbleState.title;
      bubble.setAttribute("aria-label", bubbleState.label || "");
    }
    bindFullUiEvents();
    applyThemeVars();
    updateLocalizedShellLabels();
  }

  function createInteractionPanel(state) {
    ensureFullUi();
    const id = createId("panel");
    const template = document.createElement("template");
    template.innerHTML = UI.interactionShell(t("app.dialogLabel", currentLanguage()), { instanceId: id });
    const root = template.content.firstElementChild;
    panelLayer.appendChild(root);
    const instance = {
      id,
      state: { ...state, instanceId: id },
      root,
      stream: null,
      threadHeader: root.querySelector('[data-part="thread-header"]'),
      quoteChip: root.querySelector('[data-part="quote-chip"]'),
      collapsedThreadClose: root.querySelector('[data-part="collapsed-thread-close"]'),
      inputRow: root.querySelector('[data-part="input-row"]'),
      composerSurface: root.querySelector('[data-part="composer-surface"]'),
      annotationActionSurface: root.querySelector('[data-part="annotation-action-surface"]'),
      sendActionSurface: root.querySelector('[data-part="send-action-surface"]'),
      composerError: root.querySelector('[data-part="composer-error"]'),
      answerSurface: root.querySelector('[data-part="answer-surface"]')
    };
    interactionPanels.set(id, instance);
    activateInteractionPanel(instance);
    return instance;
  }

  function getInteractionPanel(value = activePanelId) {
    if (!value) return null;
    return typeof value === "string" ? interactionPanels.get(value) || null : value;
  }

  function activateInteractionPanel(value, { raise = true } = {}) {
    const instance = getInteractionPanel(value);
    if (!instance) return null;
    activePanelId = instance.id;
    interactionStack = instance.root;
    panelState = instance.state;
    activePort = instance.stream;
    answerSurface = instance.answerSurface;
    composerSurface = instance.composerSurface;
    threadHeader = instance.threadHeader;
    quoteChip = instance.quoteChip;
    collapsedThreadClose = instance.collapsedThreadClose;
    inputRow = instance.inputRow;
    annotationActionSurface = instance.annotationActionSurface;
    sendActionSurface = instance.sendActionSurface;
    composerError = instance.composerError;
    if (raise) {
      instance.root.style.zIndex = String(++panelZIndex);
    }
    return instance;
  }

  function interactionPanelForElement(element) {
    const root = element?.closest?.(".interaction-stack[data-instance-id]");
    return root ? getInteractionPanel(root.dataset.instanceId) : null;
  }

  function visibleInteractionPanels(exceptId = "") {
    return Array.from(interactionPanels.values()).filter((instance) =>
      instance.id !== exceptId && instance.root.isConnected && !instance.root.classList.contains("hidden")
    );
  }

  function closeInteractionPanel(value = activePanelId) {
    const instance = getInteractionPanel(value);
    if (!instance) return;
    if (instance.root.classList.contains("morph-pending")) cancelMorph();
    try {
      instance.stream?.cancel?.();
    } catch (_) {
      // A completed stream can already have been cancelled.
    }
    interactionPanels.delete(instance.id);
    instance.root.remove();
    if (activePanelId === instance.id) {
      const next = Array.from(interactionPanels.values()).sort((left, right) =>
        Number(right.root.style.zIndex || 0) - Number(left.root.style.zIndex || 0)
      )[0] || null;
      if (next) {
        activateInteractionPanel(next, { raise: false });
      } else {
        activePanelId = "";
        interactionStack = null;
        panelState = null;
        activePort = null;
        answerSurface = null;
        composerSurface = null;
        threadHeader = null;
        quoteChip = null;
        collapsedThreadClose = null;
        inputRow = null;
        annotationActionSurface = null;
        sendActionSurface = null;
        composerError = null;
      }
    }
  }

  function closeTopInteractionPanel() {
    const top = Array.from(interactionPanels.values()).sort((left, right) =>
      Number(right.root.style.zIndex || 0) - Number(left.root.style.zIndex || 0)
    )[0];
    if (top) closeInteractionPanel(top);
  }

  function bindEvents() {
    document.addEventListener("mouseup", () => window.setTimeout(handleSelection, 24), true);
    document.addEventListener("keyup", (event) => {
      if (["Shift", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        window.setTimeout(handleSelection, 24);
      }
    }, true);
    ["keydown", "keyup", "keypress", "beforeinput", "input", "compositionstart", "compositionupdate", "compositionend"].forEach((type) => {
      host.addEventListener(type, stopInlineAiInputLeak);
    });
    document.addEventListener("click", handleDocumentClick, true);
    document.addEventListener("keydown", handleDocumentKeydown, true);
    document.addEventListener("mouseup", handleDragEnd, true);
    window.addEventListener("popstate", checkAnnotationPageChange);
    window.addEventListener("hashchange", checkAnnotationPageChange);
    window.addEventListener("focus", checkAnnotationPageChange);
    document.addEventListener("visibilitychange", checkAnnotationPageChange);
    window.setInterval(() => {
      if (!document.hidden && hostPageIdentity() !== lastKnownHref) checkAnnotationPageChange();
    }, 1000);
    bindBubbleEvents();
    platform.storage.onChanged(handleStorageChange);
    syncHoverListener();
    platform.messaging.onMessage((message) => {
      if (message?.type === MESSAGE_TYPES.showReady) {
        showToast(readyToastLabel());
      } else if (message?.type === MESSAGE_TYPES.openMemory) {
        const memory = memories[message.memoryId];
        if (memory) {
          openMemoryList([memory], {
            left: Math.max(24, window.innerWidth - 560),
            right: Math.max(24, window.innerWidth - 24),
            top: 96,
            bottom: 128,
            width: 520,
            height: 32
          });
        }
      }
    });
  }

  function bindFullUiEvents() {
    bindBubbleEvents();
    shadow.addEventListener("click", handleShadowClick);
    shadow.addEventListener("keydown", handleShadowKeydown);
    shadow.addEventListener("input", handleShadowInput);
    shadow.addEventListener("mousedown", handleDragStart);
    shadow.addEventListener("mouseup", updateSelectionActions);
    shadow.addEventListener("keyup", updateSelectionActions);
    shadow.addEventListener("focusout", handleShadowFocusOut);
    annotationBasket.addEventListener("dragstart", handleAnnotationBasketDragStart);
    annotationBasket.addEventListener("dragend", endAnnotationDrag);
  }

  function bindBubbleEvents() {
    bubble.addEventListener("pointerdown", handleBubblePointerDown);
    bubble.addEventListener("pointerup", handleBubblePointerUp);
    bubble.addEventListener("pointerleave", cancelBubblePress);
    bubble.addEventListener("pointercancel", cancelBubblePress);
  }

  function stopInlineAiInputLeak(event) {
    if (!isInlineAiComposedEvent(event)) {
      return;
    }
    event.stopPropagation();
  }

  function isInlineAiComposedEvent(event) {
    const path = event.composedPath?.() || [];
    return path.includes(host) || path.includes(shadow);
  }

  function handleStorageChange(changes, areaName) {
    if (areaName !== "local") {
      return;
    }

    if (changes[STORAGE_KEYS.settings]) {
      settings = mergeSettings(changes[STORAGE_KEYS.settings].newValue);
      applyThemeVars();
      updateLocalizedShellLabels();
      injectMemoryStyle();
    }

    if (changes[STORAGE_KEYS.memories]) {
      memories = normalizeMemoryCards(changes[STORAGE_KEYS.memories].newValue || {});
    }
    if (changes[STORAGE_KEYS.settings] || changes[STORAGE_KEYS.memories]) {
      rebuildMemoryIndex();
      syncHoverListener();
    }
    if (changes[STORAGE_KEYS.annotationBatches]) {
      annotationBatches = changes[STORAGE_KEYS.annotationBatches].newValue || {};
    }
    if (changes[STORAGE_KEYS.activeAnnotationBatches]) {
      activeAnnotationBatches = changes[STORAGE_KEYS.activeAnnotationBatches].newValue || {};
    }
    if (changes[STORAGE_KEYS.annotationBatches] || changes[STORAGE_KEYS.activeAnnotationBatches]) {
      const localWrite = lastLocalAnnotationWrite;
      const isOwnActiveWrite = Boolean(
        localWrite &&
        annotationBatches[localWrite.id]?.updatedAt === localWrite.updatedAt &&
        activeAnnotationBatches[localWrite.pageKey] === localWrite.id
      );
      if (isOwnActiveWrite) {
        lastLocalAnnotationWrite = null;
      } else {
        scheduleActiveAnnotationReload();
      }
    }
  }

  function handleSelection() {
    checkAnnotationPageChange();
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      hideBubble();
      return;
    }

    const range = selection.getRangeAt(0);
    if (isInsideInlineAi(range.commonAncestorContainer) || isInsideEditable(range.commonAncestorContainer)) {
      hideBubble();
      return;
    }

    const term = normalizeVisibleText(selection.toString());
    if (!isSelectableTerm(term)) {
      hideBubble();
      return;
    }

    const rect = lastUsableRect(range);
    if (!rect) {
      hideBubble();
      return;
    }

    selectionState = {
      term,
      termKey: termKeyFor(term),
      rect: rectToObject(rect),
      range: range.cloneRange(),
      context: extractSelectionContext(range, term),
      annotationContext: extractSelectionContext(range, term, true),
      sourceUrl: currentPageUrl(),
      pageTitle: hostPageTitle(),
      siteHost: hostSiteHost(),
      memories: applicableMemories().filter((memory) => memory.termKey === termKeyFor(term))
    };

    const hostMeta = platform.context?.resolveSelection?.(selectionState);
    if (hostMeta === null) {
      hideBubble();
      return;
    }
    if (hostMeta) {
      selectionState = { ...selectionState, ...hostMeta };
    }

    bubble.classList.remove("hidden");
    bubble.title = bubbleActionLabel();
    bubble.setAttribute("aria-label", bubble.title);
    positionElement(bubble, selectionState.rect, { mode: "bubble" });
  }

  function handleDocumentClick(event) {
    const target = event.target;
    const memoryMark = target?.closest ? target.closest(MEMORY_SELECTOR) : null;

    if (!memoryMark) {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        const hit = annotationRectCache.find((entry) => entry.rects.some((rect) =>
          event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
        ));
        if (hit) {
          event.preventDefault();
          event.stopPropagation();
          openAnnotationPanel(hit.annotationId);
          return;
        }
      }
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    openMemoryFromMark(memoryMark);
  }

  function handleDocumentKeydown(event) {
    if (event.key === "Escape") {
      const path = event.composedPath?.() || [];
      const focusedRoot = path.find((node) => node?.classList?.contains?.("interaction-stack"));
      if (panel && path.includes(panel)) {
        closeAnnotationPanel();
      } else if (focusedRoot) {
        closeInteractionPanel(focusedRoot.dataset.instanceId);
      } else if (interactionPanels.size) {
        closeTopInteractionPanel();
      } else if (panel && !panel.classList.contains("hidden")) {
        closeAnnotationPanel();
      }
      hideBubble();
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if ((event.key === "Enter" || event.key === " ") && event.target?.closest?.(MEMORY_SELECTOR)) {
      event.preventDefault();
      event.stopPropagation();
      openMemoryFromMark(event.target.closest(MEMORY_SELECTOR));
    }
  }

  function handleShadowClick(event) {
    const instance = interactionPanelForElement(event.target);
    if (instance) {
      activateInteractionPanel(instance);
    }
    const button = event.target?.closest?.("[data-action]");
    const action = button?.dataset.action;

    if (!action) {
      const header = event.target?.closest?.(".surface-header");
      if (header && !event.target?.closest?.("button,select")) {
        if (header.closest(".annotation-drawer")) {
          return;
        }
        if (suppressPanelHeaderClick) {
          suppressPanelHeaderClick = false;
          return;
        }
        toggleSurfaceCollapse(header.closest(".surface"));
      }
      return;
    }

    if (action === "close") {
      if (instance) closeInteractionPanel(instance);
      else closePanel();
    } else if (action === "send-new") {
      sendQuestion({ followup: false, instance });
    } else if (action === "send-followup") {
      sendQuestion({ followup: true, instance });
    } else if (action === "toggle-answer-collapse") {
      if (suppressPanelHeaderClick) {
        suppressPanelHeaderClick = false;
        return;
      }
      if (globalThis.__LOOK_HERE_DSH_CLICK_DEBUG__) {
        console.debug("[喏这里] capsule click", {
          streaming: Boolean(panelState?.streaming),
          collapsed: Boolean(panelState?.collapsed),
          chipDisabled: Boolean(quoteChip?.disabled),
          answerSurfaceHidden: Boolean(answerSurface?.classList.contains("hidden")),
          shadowSelectionCollapsed: !shadow.getSelection?.() || shadow.getSelection().isCollapsed,
          documentSelectionCollapsed: !document.getSelection() || document.getSelection().isCollapsed
        });
      }
      const selection = shadow.getSelection?.();
      if ((!selection || selection.isCollapsed) && !panelState?.streaming) {
        toggleInteractionCollapse(instance);
      }
    } else if (action === "show-followup") {
      selectCardFromButton(button);
      renderFollowupPanel(instance);
    } else if (action === "save-answer") {
      saveCurrentAnswer({ kind: "full", messageId: button.dataset.messageId, instance });
    } else if (action === "unsave-answer") {
      unsaveAnswer(button.dataset.memoryId, button.dataset.cardId, instance);
    } else if (action === "save-excerpt") {
      saveCurrentAnswer({ kind: "excerpt", messageId: button.dataset.messageId, instance });
    } else if (action === "retry-request") {
      retryLastRequest(instance);
    } else if (action === "delete-card") {
      selectCardFromButton(button);
      deleteMemoryCard(button.dataset.memoryId, button.dataset.cardId, instance);
    } else if (action === "open-hover-memory") {
      openHoverMemory();
    } else if (action === "save-annotation") {
      saveAnnotationFromPanel();
    } else if (action === "open-annotation-basket") {
      if (!annotationInteraction?.dragged) openAnnotationPanel();
    } else if (action === "edit-annotation") {
      renderAnnotationPanel(button.dataset.annotationId);
    } else if (action === "delete-annotation") {
      deleteAnnotation(button.dataset.annotationId);
    } else if (action === "copy-annotation-batch") {
      copyAnnotationBatchManually();
    } else if (action === "close-annotation-panel") {
      closeAnnotationPanel();
    }
  }

  function handleShadowKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      if (event.target?.closest?.("#panel")) closeAnnotationPanel();
      else if (interactionPanels.size) closeTopInteractionPanel();
      else closeAnnotationPanel();
      return;
    }

    if (event.key === "Enter" && event.target?.matches?.(".annotation-edit-area")) {
      if (event.metaKey || event.ctrlKey) {
        event.preventDefault();
        saveAnnotationEdit(event.target.dataset.annotationEdit, { rerender: true });
      }
      return;
    }

    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229 && event.target?.matches?.("textarea")) {
      event.preventDefault();
      const instance = interactionPanelForElement(event.target);
      sendQuestion({ followup: Boolean(instance?.state.currentCard), instance });
    }
  }

  function handleShadowFocusOut(event) {
    const editor = event.target?.matches?.(".annotation-edit-area") ? event.target : null;
    if (editor && annotationPanelState.editingAnnotationId === editor.dataset.annotationEdit) {
      saveAnnotationEdit(editor.dataset.annotationEdit, { rerender: false });
    }
  }

  function handleShadowInput(event) {
    if (event.target?.matches?.("textarea")) {
      autoGrowTextarea(event.target);
    }
  }

  function handleDragStart(event) {
    const panelInstance = interactionPanelForElement(event.target);
    if (panelInstance) activateInteractionPanel(panelInstance);
    const resizeHandle = event.target?.closest?.(".resize-handle");
    if (resizeHandle) {
      const surface = resizeHandle.closest(".surface, .answer-surface");
      const motionTarget = surface.closest(".interaction-stack") || surface;
      const rect = motionTarget.getBoundingClientRect();
      const heightRect = surface.getBoundingClientRect();
      resizeState = {
        surface: motionTarget,
        heightTarget: motionTarget === interactionStack ? answerSurface : motionTarget,
        corner: resizeHandle.dataset.resize,
        startX: event.clientX,
        startY: event.clientY,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: heightRect.height
      };
      bindDragMove();
      event.preventDefault();
      return;
    }

    const header = event.target?.closest?.(".surface-header, .quote-chip");
    if (!header || (event.target?.closest?.("button,select") && !event.target?.closest?.(".quote-chip"))) {
      return;
    }

    const surface = header.closest(".surface") || interactionStack;
    if (surface?.classList.contains("annotation-drawer")) {
      return;
    }
    const motionTarget = surface.closest(".interaction-stack") || surface;
    const rect = motionTarget.getBoundingClientRect();
    dragState = {
      surface: motionTarget,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      moved: false
    };
    bindDragMove();
    event.preventDefault();
  }

  function handleDragMove(event) {
    if (resizeState) {
      hideHistoryHint();
      resizeSurface(event);
      return;
    }

    if (!dragState) return;

    hideHistoryHint();
    const deltaX = event.clientX - dragState.startX;
    const deltaY = event.clientY - dragState.startY;
    if (Math.hypot(deltaX, deltaY) > 3) {
      dragState.moved = true;
    }
    const rect = dragState.surface.getBoundingClientRect();
    const left = clamp(dragState.left + deltaX, 8, window.innerWidth - rect.width - 8);
    const top = clamp(dragState.top + deltaY, 8, window.innerHeight - rect.height - 8);
    dragState.surface.style.left = `${left}px`;
    dragState.surface.style.top = `${top}px`;
  }

  function handleDragEnd() {
    const moved = Boolean(dragState?.moved);
    dragState = null;
    resizeState = null;
    unbindDragMove();
    if (moved) {
      suppressPanelHeaderClick = true;
      window.setTimeout(() => {
        suppressPanelHeaderClick = false;
      }, 0);
    }
  }

  function resizeSurface(event) {
    const state = resizeState;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    let left = state.left;
    let top = state.top;
    let width = state.width;
    let height = state.height;

    if (state.corner.includes("e")) {
      width = state.width + dx;
    }
    if (state.corner.includes("s")) {
      height = state.height + dy;
    }
    if (state.corner.includes("w")) {
      width = state.width - dx;
      left = state.left + dx;
    }
    if (state.corner.includes("n")) {
      height = state.height - dy;
      top = state.top + dy;
    }

    width = clamp(width, 300, window.innerWidth - 16);
    height = clamp(height, 120, window.innerHeight - 16);
    left = clamp(left, 8, window.innerWidth - width - 8);
    top = clamp(top, 8, window.innerHeight - height - 8);

    state.surface.style.left = `${left}px`;
    state.surface.style.top = `${top}px`;
    state.surface.style.width = `${width}px`;
    state.heightTarget.style.height = `${height}px`;
  }

  function handleBubblePointerDown(event) {
    if (event.button && event.button !== 0) {
      return;
    }

    window.clearTimeout(handleBubblePointerDown.timer);
    bubblePressState = {
      pointerId: event.pointerId,
      longPressHandled: false
    };
    try {
      bubble.setPointerCapture?.(event.pointerId);
    } catch (_) {
      // Synthetic pointer events and a few embedded browsers do not establish capture.
    }

    const rect = bubble.getBoundingClientRect();
    bubble.classList.add("press-hold");

    handleBubblePointerDown.timer = window.setTimeout(() => {
      if (!bubblePressState || bubblePressState.pointerId !== event.pointerId) {
        return;
      }
      bubblePressState.longPressHandled = true;
      const promptAnchor = rectToObject(bubble.getBoundingClientRect());
      triggerBubbleAction(selectionActionForGesture(settings, "long"), promptAnchor);
    }, LONG_PRESS_MS);
  }

  function handleBubblePointerUp(event) {
    const state = bubblePressState;
    cancelBubblePress(event);

    if (!state || state.longPressHandled) {
      return;
    }

    triggerBubbleAction(selectionActionForGesture(settings, "short"), rectToObject(bubble.getBoundingClientRect()));
  }

  function cancelBubblePress(event) {
    window.clearTimeout(handleBubblePointerDown.timer);
    bubblePressState = null;
    bubble?.classList.remove("press-hold");
    if (event?.pointerId !== undefined) {
      try {
        bubble.releasePointerCapture?.(event.pointerId);
      } catch (_) {
        // Pointer capture may already be gone.
      }
    }
  }

  function explainSelectionFromDot() {
    if (!selectionState) {
      return;
    }

    const originRect = rectToObject(bubble.getBoundingClientRect());
    const instance = prepareTemporaryPanelState();
    hideBubble();
    panelState.pendingQueryKind = "default";
    panelState.pendingQuery = defaultQuestionFor(panelState.term);
    renderAnswerPanel({ loading: true });
    showPanel(selectionState.rect, instance);
    morphInteractionFrom(originRect, instance, "answer", () => {
      sendQuestion({ questionOverride: instance.state.pendingQuery, followup: false, queryKind: "default", instance });
    });
  }

  function triggerBubbleAction(action, anchorRect) {
    if (action === "compose") {
      openCustomQuestionPanel(anchorRect);
      return;
    }
    explainSelectionFromDot();
  }

  function openCustomQuestionPanel(anchorRect) {
    if (!selectionState) {
      return;
    }

    const originRect = rectToObject(bubble.getBoundingClientRect());
    const instance = prepareTemporaryPanelState();
    hideBubble();
    suppressOutsideCloseUntil = Date.now() + 350;
    renderQuestionPanel(instance, { focus: false });
    showPanel(anchorRect || selectionState.rect, instance);
    morphInteractionFrom(originRect, instance, "composer", () => focusQuestionSoon(instance));
  }

  function morphInteractionFrom(originRect, instance, kind, onComplete) {
    const target = kind === "composer" ? instance?.composerSurface : instance?.answerSurface;
    if (!instance?.root || !target) {
      onComplete?.();
      return;
    }

    instance.root.classList.add("morph-pending");
    window.requestAnimationFrame(() => {
      const targetRect = rectToObject(target.getBoundingClientRect());
      animateMorph(originRect, targetRect, kind, () => {
        instance.root.classList.remove("morph-pending");
        instance.root.classList.add("morph-reveal");
        window.setTimeout(() => instance.root.classList.remove("morph-reveal"), 160);
        onComplete?.();
      });
    });
  }

  function animateMorph(originRect, targetRect, kind, onComplete) {
    cancelMorph();
    if (!morphGhost || !originRect || !targetRect || prefersReducedMotion()) {
      onComplete?.();
      return;
    }

    const start = normalizeMorphRect(originRect);
    const end = normalizeMorphRect(targetRect);
    morphGhost.className = kind;
    morphGhost.classList.remove("hidden");
    applyMorphRect(start, kind === "drawer" ? "999px" : "50%");
    const animation = morphGhost.animate([
      morphFrame(start, kind === "drawer" ? "999px" : "50%", 1),
      morphFrame(end, morphRadiusFor(kind), 1)
    ], {
      duration: 260,
      easing: "cubic-bezier(.2, .8, .2, 1)",
      fill: "forwards"
    });
    morphAnimation = animation;
    animation.finished.catch(() => {}).then(() => {
      if (morphAnimation !== animation) return;
      morphGhost.classList.add("hidden");
      morphGhost.className = "hidden";
      animation.cancel();
      morphAnimation = null;
      onComplete?.();
    });
  }

  function cancelMorph() {
    if (morphAnimation) {
      morphAnimation.cancel();
      morphAnimation = null;
    }
    morphGhost?.getAnimations?.().forEach((animation) => animation.cancel());
    morphGhost?.classList.add("hidden");
  }

  function prefersReducedMotion() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  }

  function normalizeMorphRect(rect) {
    const width = Math.max(1, Number(rect?.width) || Number(rect?.right) - Number(rect?.left) || 1);
    const height = Math.max(1, Number(rect?.height) || Number(rect?.bottom) - Number(rect?.top) || 1);
    return {
      left: Number(rect?.left) || 0,
      top: Number(rect?.top) || 0,
      width,
      height
    };
  }

  function morphRadiusFor(kind) {
    if (kind === "drawer") return "18px";
    if (kind === "answer") return "26px";
    return "999px";
  }

  function morphFrame(rect, borderRadius, opacity) {
    return {
      left: `${Math.round(rect.left)}px`,
      top: `${Math.round(rect.top)}px`,
      width: `${Math.round(rect.width)}px`,
      height: `${Math.round(rect.height)}px`,
      borderRadius,
      opacity
    };
  }

  function applyMorphRect(rect, borderRadius) {
    if (!morphGhost) return;
    Object.assign(morphGhost.style, morphFrame(rect, borderRadius, 1));
  }

  function scheduleHistoryHint(event) {
    if (isInsideInlineAi(event.target)) {
      window.clearTimeout(hoverHintHideTimer);
      hoverThrottle.cancel();
      return;
    }

    const point = { x: event.clientX, y: event.clientY, target: event.target };
    hoverThrottle.push(point);
  }

  function handleHoverMove(event) {
    if (dragState || resizeState) return;
    scheduleHistoryHint(event);
  }

  function syncHoverListener() {
    const enabled = !settings.hideReminders && memoryIndex.hasCandidates;
    if (enabled && !hoverListenerBound) {
      document.addEventListener("mousemove", handleHoverMove, true);
      hoverListenerBound = true;
      return;
    }
    if (!enabled && hoverListenerBound) {
      document.removeEventListener("mousemove", handleHoverMove, true);
      hoverListenerBound = false;
      hoverThrottle.cancel();
      hideHistoryHint();
    }
  }

  function bindDragMove() {
    if (dragMoveBound) return;
    document.addEventListener("mousemove", handleDragMove, true);
    dragMoveBound = true;
  }

  function unbindDragMove() {
    if (!dragMoveBound) return;
    document.removeEventListener("mousemove", handleDragMove, true);
    dragMoveBound = false;
  }

  function updateHistoryHint(point) {
    if (settings.hideReminders || !point || !canShowHistoryHint() || isInsideEditable(point.target)) {
      hideHistoryHint();
      return;
    }

    if (hoverHintState && pointInHoverKeepArea(point.x, point.y)) {
      window.clearTimeout(hoverHintHideTimer);
      return;
    }

    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) {
      hideHistoryHint();
      return;
    }

    const range = rangeFromPoint(point.x, point.y);
    const textNode = range?.startContainer;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE || isInsideInlineAi(textNode) || isInsideEditable(textNode)) {
      hideHistoryHint();
      return;
    }

    const match = findMemoryAtTextOffset(textNode, range.startOffset);
    if (!match) {
      scheduleHideHistoryHint();
      return;
    }

    showHistoryHint(match);
  }

  function rangeFromPoint(x, y) {
    if (document.caretRangeFromPoint) {
      return document.caretRangeFromPoint(x, y);
    }
    const position = document.caretPositionFromPoint?.(x, y);
    if (!position?.offsetNode) {
      return null;
    }
    const range = document.createRange();
    range.setStart(position.offsetNode, position.offset);
    range.collapse(true);
    return range;
  }

  function findMemoryAtTextOffset(textNode, offset) {
    const text = textNode.nodeValue || "";
    if (!text.trim()) {
      return null;
    }

    const candidates = memoryIndex.candidates;
    if (!candidates.length) {
      return null;
    }

    const haystack = settings.caseSensitive ? text : text.toLowerCase();
    for (const group of candidates) {
      const needle = settings.caseSensitive ? group.term : group.term.toLowerCase();
      let index = haystack.indexOf(needle);
      while (index !== -1) {
        const end = index + group.term.length;
        if (offset >= index && offset <= end) {
          const range = document.createRange();
          range.setStart(textNode, index);
          range.setEnd(textNode, end);
          const rect = lastUsableRect(range);
          range.detach?.();
          if (rect) {
            return {
              term: group.term,
              termKey: group.termKey,
              memories: group.memories,
              rect: rectToObject(rect)
            };
          }
        }
        index = haystack.indexOf(needle, index + Math.max(1, needle.length));
      }
    }

    return null;
  }

  function showHistoryHint(match) {
    ensureFullUi();
    window.clearTimeout(hoverHintHideTimer);
    hoverHintState = match;
    const rect = match.rect;
    historyHintLine.classList.add("hidden");

    const count = historyRecordCount(match.memories);
    historyHint.innerHTML = `<span>${escapeHtml(t("content.savedRecordCount", { count }, currentLanguage()))}</span>`;
    historyHint.classList.remove("hidden");
    window.requestAnimationFrame(() => positionHistoryHint(rect));
  }

  function historyRecordCount(memoryList) {
    return memoryList.reduce((sum, memory) => sum + (memory.cards || []).length, 0);
  }

  function positionHistoryHint(anchorRect) {
    const hintRect = historyHint.getBoundingClientRect();
    const margin = 8;
    let left = anchorRect.right + margin;
    let top = anchorRect.top + (anchorRect.height - hintRect.height) / 2;

    if (left + hintRect.width > window.innerWidth - margin) {
      left = anchorRect.left - hintRect.width - margin;
    }
    if (left < margin) {
      left = anchorRect.left;
      top = anchorRect.bottom + margin;
    }
    if (top + hintRect.height > window.innerHeight - margin) {
      top = anchorRect.top - hintRect.height - margin;
    }

    historyHint.style.left = `${Math.round(clamp(left, margin, window.innerWidth - hintRect.width - margin))}px`;
    historyHint.style.top = `${Math.round(clamp(top, margin, window.innerHeight - hintRect.height - margin))}px`;
  }

  function pointInHoverKeepArea(x, y) {
    const rects = [
      hoverHintState?.rect,
      historyHint && !historyHint.classList.contains("hidden") ? rectToObject(historyHint.getBoundingClientRect()) : null
    ].filter(Boolean);

    return rects.some((rect) =>
      x >= rect.left - 18 &&
      x <= rect.right + 18 &&
      y >= rect.top - 18 &&
      y <= rect.bottom + 18
    );
  }

  function scheduleHideHistoryHint() {
    window.clearTimeout(hoverHintHideTimer);
    hoverHintHideTimer = window.setTimeout(hideHistoryHint, 650);
  }

  function hideHistoryHint() {
    window.clearTimeout(hoverHintTimer);
    window.clearTimeout(hoverHintHideTimer);
    hoverHintState = null;
    historyHint?.classList.add("hidden");
    historyHintLine?.classList.add("hidden");
  }

  function openHoverMemory() {
    if (!hoverHintState?.memories?.length) {
      return;
    }
    const { memories: memoryList, rect } = hoverHintState;
    hideHistoryHint();
    openMemoryList(memoryList, rect);
  }

  function prepareTemporaryPanelState() {
    return createInteractionPanel({
      mode: "temp",
      id: createId("tmp"),
      term: selectionState.term,
      termKey: selectionState.termKey,
      threadId: createId("thread"),
      highlightId: createId("hl"),
      sourceUrl: selectionState.sourceUrl,
      pageTitle: selectionState.pageTitle,
      siteHost: selectionState.siteHost,
      context: selectionState.context,
      cards: [],
      currentCard: null,
      savedMemoryId: "",
      collapsed: false,
      streaming: false,
      retry: null
    });
  }

  function renderQuestionPanel(instance = getInteractionPanel(), { focus = true } = {}) {
    if (!activateInteractionPanel(instance)) return;
    panelState.mode = "inputReady";
    showInteractionSurfaces({ answer: false, composer: true });
    renderComposerSurface({ followup: false, annotation: true });
    if (focus) focusQuestionSoon(instance);
  }

  function renderAnswerPanel({ loading = Boolean(panelState?.streaming), instance = getInteractionPanel() } = {}) {
    if (!activateInteractionPanel(instance, { raise: false })) return;
    panelState.mode = loading ? "answerLoading" : (hasSavedThreadMessage(panelState.currentCard) ? "savedThread" : "answerReady");
    showInteractionSurfaces({ answer: true, composer: true });
    answerSurface.className = answerSurfaceClass();
    answerSurface.innerHTML = `${renderThread(panelState.currentCard, { loading })}${resizeHandles()}`;
    renderComposerSurface({ followup: true, loading });
    updateSelectionActions();
    keepInteractionInViewport();
  }

  function renderFollowupPanel(instance = getInteractionPanel()) {
    if (!activateInteractionPanel(instance)) return;
    panelState.mode = "followupInput";
    showInteractionSurfaces({ answer: true, composer: true });
    answerSurface.className = answerSurfaceClass();
    answerSurface.innerHTML = `${renderThread(panelState.currentCard)}${resizeHandles()}`;
    renderComposerSurface({ followup: true });
    focusQuestionSoon();
  }

  function renderHistoryPanel(memoryList, anchorRect, existingInstance = null) {
    const cards = memoryList.flatMap((memory) =>
      (memory.cards || []).map((card) => ({ ...card, memory }))
    );
    const first = memoryList[0];
    const state = {
      mode: "historyThreadOpen",
      term: first?.term || "",
      termKey: first?.termKey || "",
      threadId: first?.threadId || createId("thread"),
      highlightId: first?.highlightId || createId("hl"),
      memories: memoryList,
      cards,
      currentCard: cards[0] || null,
      savedMemoryId: first?.id || "",
      collapsed: false,
      streaming: false
    };
    const instance = existingInstance ? activateInteractionPanel(existingInstance) : createInteractionPanel(state);
    if (existingInstance) {
      Object.assign(existingInstance.state, state);
      activateInteractionPanel(existingInstance);
    }

    showInteractionSurfaces({ answer: true, composer: false });
    answerSurface.className = answerSurfaceClass();
    answerSurface.innerHTML = `${renderMemoryCards(cards)}${resizeHandles()}`;
    showPanel(anchorRect, instance);
    return instance;
  }

  function showInteractionSurfaces(visible) {
    ensureFullUi();
    interactionStack?.classList.remove("hidden");
    interactionStack?.classList.toggle("answer-collapsed", Boolean(panelState?.collapsed));
    interactionStack?.setAttribute("aria-busy", String(Boolean(panelState?.streaming)));
    threadHeader?.classList.toggle("hidden", !(visible.answer || visible.composer));
    collapsedThreadClose?.classList.toggle("hidden", !panelState?.collapsed);
    inputRow?.classList.toggle("hidden", !visible.composer);
    composerSurface?.classList.remove("hidden");
    answerSurface?.classList.toggle("hidden", !visible.answer);
    updateQuoteChip();
    if (!visible.composer) {
      annotationActionSurface?.classList.add("hidden");
      sendActionSurface?.classList.add("hidden");
      composerError?.classList.add("hidden");
    }
  }

  function renderComposerSurface({ followup = false, annotation = false, loading = false } = {}) {
    const annotationLabel = t("content.saveAnnotation", currentLanguage());
    const sendLabel = t(followup ? "content.sendFollowup" : "content.sendQuestion", currentLanguage());
    inputRow.classList.toggle("send-only", !annotation);
    composerSurface.innerHTML = UI.composerMarkup({
      readOnly: loading,
      maxLength: LIMITS.maxAnnotationNoteLength,
      inputLabel: t(followup ? "content.followupAria" : "content.customQuestionAria", currentLanguage()),
      placeholder: t(followup ? "content.followupComposerPlaceholder" : "content.askPlaceholder", currentLanguage())
    });
    annotationActionSurface.dataset.action = "save-annotation";
    annotationActionSurface.title = annotationLabel;
    annotationActionSurface.setAttribute("aria-label", annotationLabel);
    annotationActionSurface.disabled = loading;
    annotationActionSurface.classList.toggle("hidden", !annotation);
    sendActionSurface.dataset.action = followup ? "send-followup" : "send-new";
    sendActionSurface.title = sendLabel;
    sendActionSurface.setAttribute("aria-label", sendLabel);
    sendActionSurface.disabled = loading;
    sendActionSurface.classList.remove("hidden");
    composerError.textContent = "";
    composerError.classList.add("hidden");
  }

  function updateQuoteChip() {
    if (!quoteChip) {
      return;
    }
    const quote = normalizeVisibleText(panelState?.term || selectionState?.term || "");
    const canToggle = Boolean(panelState && answerSurface && !answerSurface.classList.contains("hidden"));
    const isCollapsed = Boolean(panelState?.collapsed);
    const label = `${t("content.selectedText", currentLanguage())}: ${quote}`;
    const actionLabel = canToggle
      ? t(isCollapsed ? "content.expandThreadAbout" : "content.collapseThreadAbout", { term: quote }, currentLanguage())
      : label;
    const labelNode = quoteChip.querySelector(".quote-chip-label");
    if (labelNode) {
      labelNode.textContent = truncateTitle(quote, 72);
    }
    quoteChip.title = actionLabel;
    quoteChip.setAttribute("aria-label", actionLabel);
    quoteChip.setAttribute("aria-expanded", String(canToggle && !isCollapsed));
    quoteChip.disabled = !canToggle;
    if (collapsedThreadClose) {
      const closeLabel = t("content.close", currentLanguage());
      collapsedThreadClose.title = closeLabel;
      collapsedThreadClose.setAttribute("aria-label", closeLabel);
    }
  }

  function surfaceShell(term, _eyebrow, body, options = {}) {
    const closeAction = options.closeAction || "close";
    const closeButton = options.close === false
      ? ""
      : `<button class="icon-button" type="button" data-action="${escapeHtml(closeAction)}" title="${escapeHtml(t("content.close", currentLanguage()))}" aria-label="${escapeHtml(t("content.close", currentLanguage()))}">×</button>`;
    const title = normalizeVisibleText(term);

    return `
      <header class="surface-header">
        <div>
          <h2 class="term-title" title="${escapeHtml(title)}">${escapeHtml(truncateTitle(title))}</h2>
        </div>
        <div class="header-actions">
          ${closeButton}
        </div>
      </header>
      <div class="surface-body">${body}</div>
      ${options.resizable === false ? "" : resizeHandles()}
    `;
  }

  function renderMemoryCards(cards) {
    if (!cards.length) {
      return `<div class="notice">${escapeHtml(t("content.noSavedAnswers", currentLanguage()))}</div>`;
    }
    const messages = cards
      .flatMap((card) => threadMessages(card))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return renderResponseMessages(messages);
  }

  function renderThread(card, { loading = false } = {}) {
    const messages = card ? threadMessages(card) : [];
    if (loading) {
      messages.unshift({
        query: displayQuery({ query: panelState?.pendingQuery || "", queryKind: panelState?.pendingQueryKind || "default" }, panelState?.term || ""),
        response: "",
        createdAt: Number.MAX_SAFE_INTEGER,
        loading: true,
        saved: false
      });
    }
    return renderResponseMessages(messages);
  }

  function threadMessages(card) {
    if (!card) {
      return [];
    }
    if (card.memory) {
      return [savedMessageDescriptor(card, card.memory)];
    }
    const followups = card.followups || [];
    return [
      ...followups.map((item) => ({
        query: displayQuery(item, card.term || card.memory?.term),
        response: item.response || "",
        createdAt: item.createdAt || 0,
        messageId: item.id,
        parentMessageId: card.id,
        ...savedRecordForMessage(item.id)
      })),
      {
        query: displayQuery(card, card.term || card.memory?.term),
        response: card.response || "",
        createdAt: card.createdAt || 0,
        messageId: card.id,
        parentMessageId: "",
        ...savedRecordForMessage(card.id)
      }
    ].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function savedMessageDescriptor(card, memory) {
    return {
      query: displayQuery(card, memory?.term),
      response: card.response || "",
      createdAt: card.createdAt || 0,
      messageId: card.sourceMessageId || card.id,
      parentMessageId: card.parentMessageId || "",
      saved: true,
      memoryId: memory.id,
      cardId: card.id
    };
  }

  function savedRecordForMessage(messageId) {
    const sourceMessageId = String(messageId || "");
    if (!sourceMessageId) {
      return { saved: false, memoryId: "", cardId: "" };
    }
    for (const memory of Object.values(memories)) {
      const card = (memory.cards || []).find((item) => String(item.sourceMessageId || item.id) === sourceMessageId);
      if (card) {
        return { saved: true, memoryId: memory.id, cardId: card.id };
      }
    }
    return { saved: false, memoryId: "", cardId: "" };
  }

  function hasSavedThreadMessage(card) {
    if (!card) return false;
    if (card.memory) return true;
    return Boolean(savedRecordForMessage(card.id).saved || (card.followups || []).some((item) => savedRecordForMessage(item.id).saved));
  }

  function renderResponseMessages(messages) {
    return messages.map((item, index) => {
      const latest = index === 0;
      const showSave = !item.loading;
      const saveLabel = item.saved ? t("content.unsave", currentLanguage()) : t("content.save", currentLanguage());
      return UI.responseCardMarkup({
        query: item.query,
        responseHtml: renderMarkdown(item.response || ""),
        responseId: "",
        loading: item.loading,
        latest,
        showSave,
        saved: item.saved,
        saveDisabled: Boolean(panelState?.streaming),
        saveAction: "save-answer",
        savedAction: "unsave-answer",
        messageId: item.messageId,
        memoryId: item.memoryId,
        cardId: item.cardId,
        saveLabel,
        closeLabel: t("content.close", currentLanguage())
      });
    }).join("");
  }

  function displayQuery(item, term) {
    const query = typeof item === "string" ? item : item?.query;
    const normalized = normalizeVisibleText(query);
    if (item?.queryKind === "default" || isDefaultPromptQuestion(normalized, term)) {
      return t("content.defaultQueryTitle", currentLanguage());
    }
    if (!normalized || normalized === "节选回答" || normalized === "完整回答") {
      return t("content.explain", currentLanguage());
    }
    return normalized;
  }

  function resizeHandles() {
    return `
      <div class="resize-handle" data-resize="nw" aria-hidden="true"></div>
      <div class="resize-handle" data-resize="ne" aria-hidden="true"></div>
      <div class="resize-handle" data-resize="sw" aria-hidden="true"></div>
      <div class="resize-handle" data-resize="se" aria-hidden="true"></div>
    `;
  }

  async function sendQuestion({ questionOverride = "", followup = false, queryKind = "custom", instance = getInteractionPanel() } = {}) {
    if (!activateInteractionPanel(instance) || panelState.streaming) {
      return;
    }

    const state = panelState;
    const textarea = composerSurface.querySelector(".inlineai-question");
    const panelInstance = getInteractionPanel();

    const question = normalizeVisibleText(questionOverride || textarea?.value || "");
    if (!question) {
      showError(t("content.needQuestion", currentLanguage()), false, panelInstance);
      return;
    }

    panelState.pendingQuery = question;
    panelState.pendingQueryKind = queryKind;
    panelState.streaming = true;
    renderAnswerPanel({ loading: true, instance: panelInstance });
    const responseNode = ensureResponseNode(panelInstance);
    const previousResponse = threadToText(state.currentCard);
    let answer = "";
    const renderBatcher = P.createFrameBatcher({
      commit(text) {
        const surface = panelInstance.answerSurface;
        const shouldFollow = surface.scrollHeight - surface.scrollTop - surface.clientHeight < 48;
        responseNode.innerHTML = renderMarkdown(text);
        if (shouldFollow) surface.scrollTop = surface.scrollHeight;
      }
    });

    state.retry = { questionOverride: question, followup, queryKind };
    clearError(panelInstance);
    responseNode.classList.remove("hidden");
    responseNode.innerHTML = "";
    try {
      await streamApi(panelInstance, {
        messages: buildMessages(state.term, question, previousResponse, state.context, state.currentCard?.query),
        onChunk(chunk) {
          answer += chunk;
          renderBatcher.push(answer);
        }
      });
      renderBatcher.flush();

      if (followup && state.currentCard) {
        const followupEntry = { id: createId("follow"), query: question, queryKind: "custom", response: answer, createdAt: Date.now() };
        state.currentCard.followups = [...(state.currentCard.followups || []), followupEntry];
      } else {
        state.currentCard = {
          id: createId("card"),
          messageId: createId("msg"),
          query: question,
          queryKind,
          response: answer,
          kind: "full",
          createdAt: Date.now(),
          synced: false,
          followups: []
        };
        state.cards = [state.currentCard];
      }

      state.streaming = false;
      renderAnswerPanel({ instance: panelInstance });
      showToast(t("content.temporaryAnswer", currentLanguage()));
    } catch (error) {
      renderBatcher.flush();
      state.streaming = false;
      if (interactionPanels.has(panelInstance.id)) {
        renderAnswerPanel({ instance: panelInstance });
        showError(humanizeContentError(error), true, panelInstance);
      }
    } finally {
      state.streaming = false;
    }
  }

  async function saveCurrentAnswer({ kind, messageId, instance = getInteractionPanel() }) {
    if (!activateInteractionPanel(instance) || !panelState?.currentCard) {
      showError(t("content.noAnswerToSave", currentLanguage()), false, instance);
      return;
    }

    const message = findThreadMessage(panelState.currentCard, messageId);
    if (!message) {
      showError(t("content.noAnswerToSave", currentLanguage()), false, instance);
      return;
    }
    if (savedRecordForMessage(message.id).saved) {
      return;
    }
    const excerpt = kind === "excerpt" ? getSelectedResponseExcerpt(message.id) : "";
    if (kind === "excerpt" && !excerpt) {
      showError(t("content.selectAnswerFirst", currentLanguage()), false, instance);
      return;
    }

    const scope = settings.defaultSaveScope || "all";
    const now = Date.now();
    const memory = findOrCreateMemory(scope, now);
    const card = {
      id: createId("card"),
      sourceMessageId: message.id,
      threadId: panelState.threadId || panelState.currentCard.threadId || panelState.currentCard.id,
      parentMessageId: message.parentMessageId || "",
      query: message.query,
      queryKind: message.queryKind || "custom",
      response: kind === "excerpt" ? excerpt : message.response,
      kind: kind === "excerpt" ? "excerpt" : "full",
      createdAt: message.createdAt || now,
      savedAt: now,
      synced: true
    };

    memory.cards = [...(memory.cards || []), card];
    memory.updatedAt = now;
    memories = { ...memories, [memory.id]: memory };

    await platform.storage.set({ [STORAGE_KEYS.memories]: memories });
    renderAnswerPanel({ instance });
    showToast(kind === "excerpt" ? t("content.excerptSaved", currentLanguage()) : t("content.savedToHistory", currentLanguage()));
  }

  function findThreadMessage(card, messageId) {
    if (!card) return null;
    const targetId = String(messageId || card.id);
    if (String(card.id) === targetId || String(card.sourceMessageId || "") === targetId) {
      return {
        id: card.sourceMessageId || card.id,
        parentMessageId: card.parentMessageId || "",
        query: card.query || "",
        queryKind: card.queryKind || "custom",
        response: card.response || "",
        createdAt: card.createdAt || 0
      };
    }
    const followup = (card.followups || []).find((item) => String(item.id) === targetId);
    return followup ? {
      id: followup.id,
      parentMessageId: card.id,
      query: followup.query || "",
      queryKind: followup.queryKind || "custom",
      response: followup.response || "",
      createdAt: followup.createdAt || 0
    } : null;
  }

  async function unsaveAnswer(memoryId, cardId, instance = getInteractionPanel()) {
    if (instance) activateInteractionPanel(instance);
    const memory = memories[memoryId];
    if (!memory || !cardId) {
      return;
    }
    const wasHistoryPanel = panelState?.mode === "historyThreadOpen";
    const historyAnchor = interactionStack ? rectToObject(interactionStack.getBoundingClientRect()) : null;

    const cards = (memory.cards || []).filter((card) => card.id !== cardId);
    if (cards.length) {
      memories = { ...memories, [memoryId]: { ...memory, cards, updatedAt: Date.now() } };
    } else {
      const next = { ...memories };
      delete next[memoryId];
      memories = next;
      removeLocalMarksForMemory(memoryId);
    }

    await platform.storage.set({ [STORAGE_KEYS.memories]: memories });
    if (wasHistoryPanel) {
      const remainingMemories = (panelState?.memories || [])
        .map((item) => memories[item.id])
        .filter(Boolean);
      if (remainingMemories.length) {
      renderHistoryPanel(remainingMemories, historyAnchor || { left: 12, top: 12, width: 1, height: 1, right: 13, bottom: 13 }, instance);
      } else {
        panelState.currentCard = null;
        panelState.savedMemoryId = "";
        showInteractionSurfaces({ answer: true, composer: false });
        answerSurface.className = answerSurfaceClass();
        answerSurface.innerHTML = `<div class="notice">${escapeHtml(t("content.recordDeleted", currentLanguage()))}</div>`;
      }
    } else {
      renderAnswerPanel({ instance });
    }
    showToast(t("content.unsavedFromHistory", currentLanguage()));
  }

  function findOrCreateMemory(scope, now) {
    const existing = Object.values(memories).find((memory) => {
      if (memory.termKey !== panelState.termKey || memory.scope !== scope) {
        return false;
      }
      if (scope === "page") {
        return memory.pageUrl === currentPageUrl();
      }
      if (scope === "site") {
        return domainsOverlap(memory.siteDomains || domainFamily(memory.siteHost), domainFamily(hostSiteHost()));
      }
      return true;
    });

    if (existing) {
      return { ...existing, cards: [...(existing.cards || [])] };
    }

    const id = createId("mem");
    return {
      id,
      threadId: panelState.threadId || createId("thread"),
      highlightId: panelState.highlightId || createId("hl"),
      term: panelState.term,
      termKey: panelState.termKey,
      pageTitle: hostPageTitle(),
      pageUrl: currentPageUrl(),
      siteHost: hostSiteHost(),
      siteDomains: domainFamily(hostSiteHost()),
      savedAt: now,
      updatedAt: now,
      saved: true,
      scope,
      reminder: settings.defaultReminder || "hoverWeak",
      cards: []
    };
  }

  async function deleteMemoryCard(memoryId, cardId, instance = getInteractionPanel()) {
    if (instance) activateInteractionPanel(instance);
    const memory = memories[memoryId];
    if (!memory) {
      return;
    }
    const confirmed = window.confirm(t("content.deleteCardConfirm", { term: memory.term }, currentLanguage()));
    if (!confirmed) {
      return;
    }

    const cards = (memory.cards || []).filter((card) => card.id !== cardId);
    if (!cards.length) {
      const next = { ...memories };
      delete next[memoryId];
      memories = next;
    } else {
      memories = { ...memories, [memoryId]: { ...memory, cards, updatedAt: Date.now() } };
    }

    await platform.storage.set({ [STORAGE_KEYS.memories]: memories });
    removeLocalMarksForMemory(memoryId);
    if (memories[memoryId]) {
      renderHistoryPanel([memories[memoryId]], rectToObject(interactionStack.getBoundingClientRect()), instance);
      return;
    }
    if (panelState) {
      panelState.currentCard = null;
      panelState.savedMemoryId = "";
      showInteractionSurfaces({ answer: true, composer: false });
      answerSurface.className = answerSurfaceClass();
      answerSurface.innerHTML = `<div class="notice">${escapeHtml(t("content.recordDeleted", currentLanguage()))}</div>`;
    }
  }

  function toggleSurfaceCollapse(surface) {
    if (!surface) {
      return;
    }
    if (surface.id === "panel") {
      annotationPanelState.collapsed = !annotationPanelState.collapsed;
      surface.classList.toggle("collapsed", annotationPanelState.collapsed);
      return;
    }
    surface.classList.toggle("collapsed");
  }

  function toggleInteractionCollapse(instance = getInteractionPanel()) {
    if (!activateInteractionPanel(instance) || !panelState || !answerSurface || answerSurface.classList.contains("hidden")) {
      return;
    }
    panelState.collapsed = !panelState.collapsed;
    interactionStack.classList.toggle("answer-collapsed", panelState.collapsed);
    collapsedThreadClose?.classList.toggle("hidden", !panelState.collapsed);
    updateQuoteChip();
    keepInteractionInViewport(instance);
  }

  function openMemoryFromMark(mark) {
    const key = mark.getAttribute(TERM_KEY_ATTR) || termKeyFor(mark.textContent);
    const isLocalSavedMark = mark.classList.contains(CSS.localHighlightClass);
    const memoryIds = (mark.getAttribute(MEMORY_ID_ATTR) || "").split(",").filter(Boolean);
    const list = memoryIds
      .map((id) => memories[id])
      .filter(Boolean)
      .filter((memory) => isMemoryApplicable(memory) && (isLocalSavedMark || hasSyncedCards(memory)));
    const fallback = applicableMemories().filter((memory) => memory.termKey === key && hasSyncedCards(memory));
    const memoryList = list.length ? list : fallback;
    if (!memoryList.length) {
      return;
    }
    openMemoryList(memoryList, rectToObject(mark.getBoundingClientRect()));
  }

  function openMemoryList(memoryList, anchorRect) {
    hideHistoryHint();
    hideBubble();
    renderHistoryPanel(memoryList, anchorRect);
  }

  function panelClass() {
    return [
      "surface",
      annotationPanelState.collapsed ? "collapsed" : ""
    ].filter(Boolean).join(" ");
  }

  function answerSurfaceClass() {
    return [
      "answer-surface",
      "response-stack"
    ].filter(Boolean).join(" ");
  }

  function applyThemeVars() {
    if (!host) {
      return;
    }
    const preset = getThemePreset(settings.highlightColor);
    host.style.setProperty("--iai-orange", preset.value);
    host.style.setProperty("--iai-accent", preset.value);
    host.style.setProperty("--iai-accent-strong", preset.strong);
    host.style.setProperty("--iai-accent-rgb", preset.rgb);
    host.style.setProperty("--iai-accent-soft", preset.soft);
    host.style.setProperty("--iai-accent-foreground", preset.foreground);
    host.style.setProperty("--iai-accent-border", preset.border);
    host.style.setProperty("--iai-accent-shadow", preset.shadow);
  }

  function panelIsOpen() {
    return Boolean((panel && !panel.classList.contains("hidden")) || interactionPanels.size);
  }

  function canShowHistoryHint() {
    return UI.canShowHistoryHint({
      annotationOpen: Boolean(panel && !panel.classList.contains("hidden")),
      panels: visibleInteractionPanels().map((instance) => ({
        collapsed: Boolean(instance.state.collapsed),
        streaming: Boolean(instance.state.streaming)
      }))
    });
  }

  function selectCardFromButton(button) {
    const memoryId = button?.dataset?.memoryId;
    const cardId = button?.dataset?.cardId;
    if (!memoryId || !cardId || !panelState) {
      return;
    }
    const memory = memories[memoryId];
    const card = memory?.cards?.find((item) => item.id === cardId);
    if (!memory || !card) {
      return;
    }
    panelState.currentCard = { ...card, memory };
    panelState.savedMemoryId = memory.id;
  }

  function retryLastRequest(instance = getInteractionPanel()) {
    if (!activateInteractionPanel(instance) || !panelState?.retry) {
      return;
    }
    sendQuestion({ ...panelState.retry, instance });
  }

  function threadToText(card) {
    if (!card) {
      return "";
    }
    return [
      t("content.threadQuestion", { query: card.query || "" }, currentLanguage()),
      t("content.threadAnswer", { answer: card.response || "" }, currentLanguage()),
      ...(card.followups || []).flatMap((item) => [
        t("content.threadFollowup", { query: item.query || "" }, currentLanguage()),
        t("content.threadAnswer", { answer: item.response || "" }, currentLanguage())
      ])
    ].join("\n");
  }

  function humanizeContentError(error) {
    const message = String(error?.message || error || t("content.requestFailed", currentLanguage()));
    if (/extension context invalidated/i.test(message)) {
      return t("content.contextInvalidated", currentLanguage());
    }
    return message;
  }

  function buildMessages(term, question, previousResponse, context, previousQuestion = "") {
    const system = [
      t("content.system.1", currentLanguage()),
      t("content.system.2", currentLanguage()),
      t("content.system.3", currentLanguage()),
      t("content.system.4", currentLanguage()),
      t("content.system.5", currentLanguage())
    ].join("\n");
    const contextBlock = formatContextBlock(context);

    if (previousResponse) {
      const previousPrompt = previousQuestion || defaultQuestionFor(term);
      return [
        { role: "system", content: system },
        { role: "user", content: `${t("content.selectedText", currentLanguage())}: ${term}${contextBlock}\n\n${t("content.question", currentLanguage())}: ${previousPrompt}` },
        { role: "assistant", content: previousResponse },
        { role: "user", content: `${t("content.continueAround", { term, question }, currentLanguage())}${contextBlock}` }
      ];
    }

    return [
      { role: "system", content: system },
      { role: "user", content: `${t("content.selectedText", currentLanguage())}: ${term}${contextBlock}\n\n${t("content.question", currentLanguage())}: ${question}` }
    ];
  }

  function streamApi(instance, { messages, onChunk }) {
    const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return new Promise((resolve, reject) => {
      let settled = false;
      let stream = null;

      function finish(callback, value) {
        if (settled) {
          return;
        }
        settled = true;
        if (instance.stream === stream) instance.stream = null;
        if (activePanelId === instance.id) activePort = instance.stream;
        try {
          stream?.cancel();
        } catch (_) {
          // The stream may already be cancelled.
        }
        callback(value);
      }

      try {
        stream = platform.ai.stream({
          requestId,
          messages,
          onChunk: (chunk) => onChunk(chunk || ""),
          onDone: () => finish(resolve),
          onError: (message) => finish(reject, new Error(message || t("content.apiFailed", currentLanguage()))),
          onDisconnect: () => finish(reject, new Error(t("content.backgroundDisconnected", currentLanguage())))
        });
        instance.stream = stream;
        if (activePanelId === instance.id) activePort = stream;
      } catch (error) {
        reject(error);
      }
    });
  }

  function removeLocalMarksForMemory(memoryId) {
    document.querySelectorAll(`mark.${CSS.localHighlightClass}`).forEach((mark) => {
      const ids = (mark.getAttribute(MEMORY_ID_ATTR) || "").split(",").filter(Boolean);
      if (!ids.includes(memoryId)) {
        return;
      }
      const text = document.createTextNode(mark.textContent || "");
      mark.replaceWith(text);
      text.parentNode?.normalize();
    });
  }

  function applicableMemories() {
    return Object.values(memories).filter(isMemoryApplicable);
  }

  function rebuildMemoryIndex() {
    memoryIndex = P.buildMemoryIndex(memories, isMemoryApplicable, hasSyncedCards, termKeyFor);
  }

  function isMemoryApplicable(memory) {
    if (!memory?.saved) {
      return false;
    }
    if (memory.scope === "page") {
      return memory.pageUrl === currentPageUrl();
    }
    if (memory.scope === "site") {
      return domainsOverlap(memory.siteDomains || domainFamily(memory.siteHost), domainFamily(hostSiteHost()));
    }
    return memory.scope === "all";
  }

  function hasSyncedCards(memory) {
    return (memory.cards || []).length > 0;
  }

  function injectMemoryStyle() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.head.appendChild(style);
    }
    const weakColor = "rgba(115, 115, 115, 0.55)";

    style.textContent = `
      mark.${CSS.highlightClass},
      mark.${CSS.localHighlightClass} {
        background: transparent;
        color: inherit;
        cursor: pointer;
        border-radius: 3px;
        padding: 0;
        text-decoration: none;
        -webkit-box-decoration-break: clone;
        box-decoration-break: clone;
      }
      mark.${CSS.highlightClass}:hover,
      mark.${CSS.highlightClass}:focus,
      mark.${CSS.localHighlightClass}:hover,
      mark.${CSS.localHighlightClass}:focus {
        background-image: repeating-linear-gradient(90deg, ${weakColor} 0 2px, transparent 2px 6px);
        background-position: left calc(100% - 0.02em);
        background-size: 100% 2px;
        background-repeat: no-repeat;
      }
      mark.${CSS.highlightClass}:focus,
      mark.${CSS.localHighlightClass}:focus {
        outline: 2px solid rgba(var(--iai-accent-rgb), 0.32);
        outline-offset: 2px;
      }
    `;
  }

  function showPanel(anchorRect, instance = null) {
    hideHistoryHint();
    const target = instance?.root || (annotationPanelState.open ? panel : interactionStack);
    if (!target) return;
    target.classList.remove("hidden");
    window.requestAnimationFrame(() => {
      if (!instance) {
        positionElement(target, anchorRect, { mode: "panel" });
        return;
      }
      const rect = target.getBoundingClientRect();
      const occupied = visibleInteractionPanels(instance.id).map((item) => rectToObject(item.root.getBoundingClientRect()));
      const placement = L.placePanel({
        anchor: anchorRect,
        width: rect.width || 560,
        height: rect.height || 280,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        occupied
      });
      target.style.left = `${Math.round(placement.left)}px`;
      target.style.top = `${Math.round(placement.top)}px`;
    });
  }

  function keepInteractionInViewport(instance = getInteractionPanel()) {
    if (!activateInteractionPanel(instance, { raise: false })) return;
    window.requestAnimationFrame(() => {
      if (!interactionStack || interactionStack.classList.contains("hidden")) {
        return;
      }
      const margin = 12;
      const rect = interactionStack.getBoundingClientRect();
      const left = clamp(rect.left, margin, Math.max(margin, window.innerWidth - rect.width - margin));
      const top = clamp(rect.top, margin, Math.max(margin, window.innerHeight - rect.height - margin));
      interactionStack.style.left = `${Math.round(left)}px`;
      interactionStack.style.top = `${Math.round(top)}px`;
    });
  }

  function closePanel() {
    if (interactionPanels.size) {
      closeInteractionPanel();
      return;
    }
    closeAnnotationPanel();
  }

  function closeAnnotationPanel() {
    const wasDrawer = panel?.classList.contains("annotation-drawer");
    cancelMorph();
    panel?.classList.add("hidden");
    panel?.classList.remove("collapsed", "annotation-drawer", "morph-pending");
    annotationPanelState = { collapsed: false, editingAnnotationId: "", open: false };
    if (wasDrawer) renderAnnotationBasket(false);
  }

  function hideBubble() {
    cancelBubblePress();
    bubble?.classList.add("hidden");
  }

  function positionElement(element, anchorRect, options) {
    const margin = 12;
    const rect = element.getBoundingClientRect();
    const width = rect.width || (options.mode === "bubble" ? 16 : 560);
    const height = rect.height || (options.mode === "bubble" ? 16 : 280);

    if (options.mode === "bubble") {
      let left = anchorRect.right + 8;
      let top = anchorRect.bottom + 8;
      if (left + width > window.innerWidth - margin) {
        left = anchorRect.right - width;
      }
      if (top + height > window.innerHeight - margin) {
        top = anchorRect.top - height - 8;
      }
      element.style.left = `${Math.round(clamp(left, margin, window.innerWidth - width - margin))}px`;
      element.style.top = `${Math.round(clamp(top, margin, window.innerHeight - height - margin))}px`;
      return;
    }

    const center = anchorRect.left + anchorRect.width / 2;
    let left = center - width / 2;
    let top = anchorRect.bottom + 12;
    if (top + height > window.innerHeight - margin) {
      top = anchorRect.top - height - 12;
    }
    if (top + height > window.innerHeight - margin) {
      top = window.innerHeight - height - margin;
    }
    if (top < margin) {
      top = margin;
    }
    element.style.left = `${Math.round(clamp(left, margin, window.innerWidth - width - margin))}px`;
    element.style.top = `${Math.round(top)}px`;
  }

  function lastUsableRect(range) {
    const rects = Array.from(range.getClientRects()).filter((item) => item.width > 0 && item.height > 0);
    if (rects.length) {
      return rects[rects.length - 1];
    }
    const rect = range.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? rect : null;
  }

  function extractSelectionContext(range, term, force) {
    if (!force && !settings.includePageContext) {
      return null;
    }

    const root = findReadableContextRoot(range.commonAncestorContainer);
    if (!root) {
      return null;
    }

    try {
      const beforeRange = document.createRange();
      beforeRange.selectNodeContents(root);
      beforeRange.setEnd(range.startContainer, range.startOffset);

      const afterRange = document.createRange();
      afterRange.selectNodeContents(root);
      afterRange.setStart(range.endContainer, range.endOffset);

      return {
        before: normalizeVisibleText(beforeRange.toString()).slice(-180),
        selected: normalizeVisibleText(term),
        after: normalizeVisibleText(afterRange.toString()).slice(0, 180)
      };
    } catch (error) {
      console.warn("[喏这里] Could not extract context:", error);
      return null;
    }
  }

  function findReadableContextRoot(node) {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    if (!element) {
      return null;
    }
    return element.closest?.("p, li, blockquote, article, section, main, [data-message-author-role], [class*='message'], [class*='markdown']") || element;
  }

  function ensureResponseNode(instance = getInteractionPanel()) {
    const surface = instance?.answerSurface;
    let responseNode = surface?.querySelector(".response-card.latest .response");
    if (!responseNode) {
      const body = surface?.querySelector(".response-card.latest .response-body");
      if (!body) {
        throw new Error("Missing active response card");
      }
      responseNode = document.createElement("div");
      responseNode.className = "response";
      body.appendChild(responseNode);
    }
    return responseNode;
  }

  function updateSelectionActions() {
    const selected = getSelectedResponseExcerpt();
    shadow.querySelectorAll(".response-favourite[data-message-id]").forEach((save) => {
      if (save.dataset.action === "unsave-answer" || save.disabled) return;
      const excerpt = selected?.messageId === save.dataset.messageId ? selected.text : "";
      const label = excerpt ? t("content.saveExcerpt", currentLanguage()) : t("content.save", currentLanguage());
      save.dataset.action = excerpt ? "save-excerpt" : "save-answer";
      save.title = label;
      save.setAttribute("aria-label", label);
    });
  }

  function getSelectedResponseExcerpt(expectedMessageId = "") {
    const selection = shadow.getSelection?.() || document.getSelection();
    const text = normalizeVisibleText(selection?.toString() || "");
    if (!text) {
      return "";
    }
    const range = selection.rangeCount ? selection.getRangeAt(0) : null;
    const container = range?.commonAncestorContainer;
    const element = container?.nodeType === Node.ELEMENT_NODE ? container : container?.parentElement;
    const response = element?.closest?.(".response[data-message-id]");
    if (!response) {
      return "";
    }
    const messageId = response.dataset.messageId || "";
    if (expectedMessageId && messageId !== expectedMessageId) {
      return "";
    }
    return expectedMessageId ? text.slice(0, 1200) : { messageId, text: text.slice(0, 1200) };
  }

  function showError(message, retryable = false, instance = getInteractionPanel()) {
    const node = instance?.composerError;
    if (node) {
      node.classList.add("error");
      node.innerHTML = `
        <span>${escapeHtml(message)}</span>
        ${retryable ? `<button class="button" type="button" data-action="retry-request">${escapeHtml(t("content.retry", currentLanguage()))}</button>` : ""}
      `;
      node.classList.remove("hidden");
    }
  }

  function clearError(instance = getInteractionPanel()) {
    const node = instance?.composerError;
    if (node) {
      node.textContent = "";
      node.classList.add("error");
      node.classList.add("hidden");
    }
  }

  function focusQuestionSoon(instance = getInteractionPanel()) {
    window.setTimeout(() => {
      const textarea = instance?.composerSurface?.querySelector(".inlineai-question");
      if (!textarea || textarea.closest(".hidden")) {
        return;
      }
      textarea.focus();
      textarea.select();
      autoGrowTextarea(textarea);
    }, 40);
  }

  function autoGrowTextarea(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 80)}px`;
  }

  function showToast(message) {
    if (!toast) {
      return;
    }
    toast.textContent = message;
    toast.classList.remove("hidden");
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => toast.classList.add("hidden"), 2600);
  }

  function defaultQuestionFor(term) {
    return String(settings.defaultQuestion || "").replaceAll("{{term}}", term);
  }

  function bubbleActionLabel() {
    return t(
      settings.selectionActionPriority === "annotationFirst"
        ? "content.bubbleAnnotationFirstTitle"
        : "content.bubbleExplanationFirstTitle",
      currentLanguage()
    );
  }

  function readyToastLabel() {
    return t(
      settings.selectionActionPriority === "annotationFirst"
        ? "content.readyToastAnnotationFirst"
        : "content.readyToastExplanationFirst",
      currentLanguage()
    );
  }

  function formatContextBlock(context) {
    if (!settings.includePageContext || !context || (!context.before && !context.after)) {
      return "";
    }
    return `\n\n${t("content.contextTitle", currentLanguage())}:\n${t("content.contextBefore", currentLanguage())}: ${context.before || t("content.none", currentLanguage())}\n${t("content.contextSelected", currentLanguage())}: ${context.selected || t("content.none", currentLanguage())}\n${t("content.contextAfter", currentLanguage())}: ${context.after || t("content.none", currentLanguage())}`;
  }

  function currentLanguage() {
    return getEffectiveLanguage(settings);
  }

  function updateLocalizedShellLabels() {
    if (!host) {
      return;
    }
    host.style.setProperty("--iai-waiting-text", JSON.stringify(t("content.waiting", currentLanguage())));
    if (bubble) {
      const bubbleLabel = bubbleActionLabel();
      bubble.title = bubbleLabel;
      bubble.setAttribute("aria-label", bubbleLabel);
    }
    if (historyHint) {
      historyHint.title = t("content.historyHintTitle", currentLanguage());
      historyHint.setAttribute("aria-label", historyHint.title);
    }
    if (panel) {
      panel.setAttribute("aria-label", t("app.dialogLabel", currentLanguage()));
    }
    const activeBeforeLocalization = getInteractionPanel();
    interactionPanels.forEach((instance) => {
      activateInteractionPanel(instance, { raise: false });
      interactionStack.setAttribute("aria-label", t("app.dialogLabel", currentLanguage()));
      updateQuoteChip();
    });
    if (activeBeforeLocalization) activateInteractionPanel(activeBeforeLocalization, { raise: false });
    if (activeAnnotationBatch) {
      renderAnnotationBasket(false);
    }
  }

  function renderMarkdown(text) {
    const escaped = escapeHtml(text || "");
    return escaped
      .replace(/```([\s\S]*?)```/g, "<pre><code>$1</code></pre>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\n{2,}/g, "</p><p>")
      .replace(/\n/g, "<br>")
      .replace(/^(.+)$/s, "<p>$1</p>");
  }

  function escapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function normalizeVisibleText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function truncateTitle(value, limit = 42) {
    const text = normalizeVisibleText(value);
    return text.length > limit ? `${text.slice(0, limit)}...` : text;
  }

  function termKeyFor(term) {
    const normalized = normalizeVisibleText(term);
    return (settings.caseSensitive ? normalized : normalized.toLowerCase()).slice(0, LIMITS.maxTermKeyLength);
  }

  function currentPageUrl() {
    return platform.context?.currentDocument?.().url || `${location.origin}${location.pathname}${location.search}`;
  }

  function hostPageIdentity() {
    return platform.context?.currentScope?.().pageIdentity || location.href;
  }

  function hostPageTitle() {
    return platform.context?.currentDocument?.().title || document.title || location.href;
  }

  function hostSiteHost() {
    return platform.context?.currentDocument?.().host || location.hostname;
  }

  function domainFamily(hostname) {
    const host = String(hostname || "").toLowerCase().replace(/^\.+|\.+$/g, "");
    if (!host) {
      return [];
    }
    if (host === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
      return [host];
    }
    const parts = host.split(".").filter(Boolean);
    const domains = new Set([host]);
    for (let index = 0; index <= parts.length - 2; index += 1) {
      domains.add(parts.slice(index).join("."));
    }
    return Array.from(domains);
  }

  function domainsOverlap(left, right) {
    const leftSet = new Set((left || []).map((item) => String(item).toLowerCase()));
    return (right || []).some((item) => leftSet.has(String(item).toLowerCase()));
  }

  function annotationPageKey() {
    return platform.context?.currentScope?.().pageKey || A.pageKeyFor(location);
  }

  async function loadActiveAnnotationBatch() {
    const id = activeAnnotationBatches[annotationPageKey()];
    activeAnnotationBatch = id && annotationBatches[id] ? A.normalizeBatch(annotationBatches[id]) : null;
    annotationRanges.clear();
    if (activeAnnotationBatch?.items?.length) {
      ensureFullUi();
      const restoredRanges = AR.restoreAnchors(activeAnnotationBatch.items);
      for (const item of activeAnnotationBatch.items) {
        const restored = restoredRanges.get(item.id) || { range: null, matchCount: 0 };
        if (restored.range) annotationRanges.set(item.id, restored.range);
        item.anchorState = restored.range ? "ready" : "missing";
        item.matchCount = Math.max(item.matchCount || 1, restored.matchCount || 0);
      }
      bindAnnotationObservers();
      renderAnnotationBasket(false);
      scheduleAnnotationHighlights();
    } else {
      clearAnnotationUi();
    }
  }

  function scheduleActiveAnnotationReload() {
    window.clearTimeout(annotationReloadTimer);
    annotationReloadTimer = window.setTimeout(() => {
      annotationReloadTimer = null;
      void loadActiveAnnotationBatch();
    }, 0);
  }

  async function saveActiveAnnotationBatch() {
    if (!activeAnnotationBatch) return;
    activeAnnotationBatch = A.normalizeBatch(activeAnnotationBatch);
    activeAnnotationBatch.updatedAt = Date.now();
    annotationBatches[activeAnnotationBatch.id] = activeAnnotationBatch;
    if (!A.canTransition(activeAnnotationBatch.status, A.STATUS.collecting) &&
        [A.STATUS.injected, A.STATUS.copiedManual, A.STATUS.pastedAfterFallback].includes(activeAnnotationBatch.status)) {
      delete activeAnnotationBatches[activeAnnotationBatch.pageKey];
    } else {
      activeAnnotationBatches[activeAnnotationBatch.pageKey] = activeAnnotationBatch.id;
    }
    lastLocalAnnotationWrite = {
      id: activeAnnotationBatch.id,
      pageKey: activeAnnotationBatch.pageKey,
      updatedAt: activeAnnotationBatch.updatedAt
    };
    await platform.storage.set({
      [STORAGE_KEYS.annotationBatches]: annotationBatches,
      [STORAGE_KEYS.activeAnnotationBatches]: activeAnnotationBatches
    });
    syncAnnotationPasteListeners();
  }

  async function saveAnnotationFromPanel() {
    const instance = getInteractionPanel();
    const input = instance?.composerSurface?.querySelector(".inlineai-question");
    const note = String(input?.value || "").trim();
    if (!note) return showError(t("content.annotationNeedNote", currentLanguage()));
    if (!selectionState?.range || selectionState.term.length > LIMITS.maxAnnotationSelectionLength) {
      return showError(t("content.annotationSelectionTooLong", currentLanguage()));
    }
    if (note.length > LIMITS.maxAnnotationNoteLength) return showError(t("content.annotationTooLong", currentLanguage()));
    if (activeAnnotationBatch?.items?.length >= LIMITS.maxAnnotationsPerBatch) {
      return showError(t("content.annotationLimit", currentLanguage()));
    }

    const pageKey = annotationPageKey();
    if (!activeAnnotationBatch || activeAnnotationBatch.pageKey !== pageKey) {
      activeAnnotationBatch = A.createBatch({
        pageKey,
        pageUrl: hostPageIdentity(),
        pageTitle: hostPageTitle(),
        siteHost: hostSiteHost()
      });
    }
    if (activeAnnotationBatch.status === A.STATUS.copiedPendingPaste) activeAnnotationBatch = A.resetAfterEdit(activeAnnotationBatch);
    const now = Date.now();
    const anchorRange = (platform.context?.resolveAnchor?.(selectionState)) || selectionState.range;
    const item = A.normalizeItem({
      id: A.createId("annotation"),
      quote: selectionState.term,
      note,
      context: selectionState.annotationContext,
      anchor: AR.createAnchor(anchorRange, selectionState.term),
      order: activeAnnotationBatch.items.length,
      createdAt: now,
      updatedAt: now
    }, activeAnnotationBatch.items.length);
    activeAnnotationBatch.items.push(item);
    if (selectionState.dsh) {
      item.dsh = { host: "dsh", ...selectionState.dsh };
    }
    annotationRanges.set(item.id, anchorRange.cloneRange());
    await saveActiveAnnotationBatch();
    closeInteractionPanel(instance);
    hideBubble();
    window.getSelection()?.removeAllRanges();
    bindAnnotationObservers();
    scheduleAnnotationHighlights();
    renderAnnotationBasket(true);
  }

  function renderAnnotationBasket(expanded) {
    if (!activeAnnotationBatch?.items?.length) return clearAnnotationUi();
    const count = activeAnnotationBatch.items.length;
    const copied = activeAnnotationBatch.status === A.STATUS.copiedPendingPaste;
    if (expanded && !copied) {
      annotationBasketExpandedUntil = Date.now() + 4000;
    }
    const showExpanded = copied || Date.now() < annotationBasketExpandedUntil;
    clearAnnotationBasketTimers();
    annotationBasket.classList.remove("hidden", "dragging", "compacting");
    annotationBasket.classList.toggle("compact", !showExpanded);
    annotationBasket.classList.toggle("copied", copied);
    if (copied) {
      annotationBasket.innerHTML = `<span class="annotation-basket-label">${escapeHtml(t("content.annotationCopied", currentLanguage()))}</span><span class="annotation-basket-check" aria-hidden="true">✓</span>`;
    } else {
      const labelKey = count === 1 ? "content.annotationBasketLabelOne" : "content.annotationBasketLabelMany";
      annotationBasket.innerHTML = `<span class="annotation-basket-count">${count}</span><span class="annotation-basket-label">${escapeHtml(t(labelKey, currentLanguage()))}</span>`;
    }
    const basketAria = t("content.annotationBasketAria", { count }, currentLanguage());
    annotationBasket.setAttribute("aria-label", copied ? `${t("content.annotationCopied", currentLanguage())}. ${basketAria}` : basketAria);
    annotationBasket.setAttribute("title", t("content.annotationSaved", { count }, currentLanguage()));
    if (showExpanded && !copied) {
      const remaining = Math.max(0, annotationBasketExpandedUntil - Date.now());
      annotationBasketTimer = window.setTimeout(() => {
        annotationBasket.classList.add("compacting");
        annotationBasketCompactTimer = window.setTimeout(() => renderAnnotationBasket(false), 200);
      }, remaining);
    }
  }

  function clearAnnotationBasketTimers() {
    window.clearTimeout(annotationBasketTimer);
    window.clearTimeout(annotationBasketCompactTimer);
    annotationBasketTimer = null;
    annotationBasketCompactTimer = null;
  }

  function openAnnotationPanel(annotationId) {
    if (!activeAnnotationBatch?.items?.length) return;
    const originRect = annotationBasket && !annotationBasket.classList.contains("hidden")
      ? rectToObject(annotationBasket.getBoundingClientRect())
      : null;
    annotationPanelState = { mode: "annotations", editingAnnotationId: annotationId || "", collapsed: false, open: true };
    renderAnnotationPanel(annotationId || "");
    panel.classList.add("annotation-drawer", "morph-pending");
    panel.classList.remove("hidden");
    panel.style.removeProperty("left");
    panel.style.removeProperty("top");
    panel.style.removeProperty("width");
    panel.style.removeProperty("height");
    annotationBasket?.classList.add("hidden");
    window.requestAnimationFrame(() => {
      const targetRect = rectToObject(panel.getBoundingClientRect());
      animateMorph(originRect, targetRect, "drawer", () => panel.classList.remove("morph-pending"));
    });
  }

  function renderAnnotationPanel(editingId) {
    if (!activeAnnotationBatch) return closeAnnotationPanel();
    const items = A.sortItems(activeAnnotationBatch.items);
    const info = A.payloadInfo(activeAnnotationBatch, currentLanguage());
    annotationPanelState = { mode: "annotations", editingAnnotationId: editingId || "", collapsed: false, open: true };
    const cards = items.map((item) => {
      const editing = item.id === editingId;
      const preview = annotationPreviewParts(item);
      return `<article class="annotation-card" data-annotation-id="${escapeHtml(item.id)}">
        <button class="annotation-delete" type="button" data-action="delete-annotation" data-annotation-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(t("content.annotationDelete", currentLanguage()))}">×</button>
        <blockquote class="annotation-quote"><span>${escapeHtml(preview.before)}</span><strong>${escapeHtml(item.quote)}</strong><span>${escapeHtml(preview.after)}</span>${item.anchorState === "missing" ? `<small class="annotation-location-note">${escapeHtml(t("content.annotationAnchorMissing", currentLanguage()))}</small>` : ""}</blockquote>
        ${editing ? `<textarea class="annotation-edit-area" data-annotation-edit="${escapeHtml(item.id)}" maxlength="${LIMITS.maxAnnotationNoteLength}" aria-label="${escapeHtml(t("content.annotationEdit", currentLanguage()))}">${escapeHtml(item.note)}</textarea>` : `<button class="annotation-note-button" type="button" data-action="edit-annotation" data-annotation-id="${escapeHtml(item.id)}">${escapeHtml(item.note)}</button>`}
      </article>`;
    }).join("");
    panel.className = `${panelClass()} annotation-panel annotation-drawer`;
    panel.innerHTML = surfaceShell(t("content.annotationPanelTitle", { count: items.length }, currentLanguage()), "", `
      ${info.tooLong ? `<div class="notice error">${escapeHtml(t("content.annotationTooLong", currentLanguage()))}</div>` : ""}
      <div class="annotation-list">${cards}</div>
      <div class="annotation-footer"><button class="button primary" type="button" data-action="copy-annotation-batch" ${info.tooLong ? "disabled" : ""}>${escapeHtml(t("content.annotationCopyAll", currentLanguage()))}</button></div>
    `, { closeAction: "close-annotation-panel", resizable: false });
    if (editingId) window.setTimeout(() => {
      const editor = findAnnotationEditArea(editingId);
      editor?.focus();
      editor?.setSelectionRange?.(editor.value.length, editor.value.length);
    }, 0);
  }

  function annotationPreviewParts(item) {
    const sideLimit = 44;
    const rawBefore = A.normalizeText(item.context?.before || "");
    const rawAfter = A.normalizeText(item.context?.after || "");
    const before = rawBefore.length > sideLimit ? `…${rawBefore.slice(-sideLimit)}` : rawBefore;
    const after = rawAfter.length > sideLimit ? `${rawAfter.slice(0, sideLimit)}…` : rawAfter;
    return {
      before: before ? `${before} ` : "",
      after: after ? ` ${after}` : ""
    };
  }

  async function saveAnnotationEdit(id, { rerender = true } = {}) {
    const item = activeAnnotationBatch?.items.find((entry) => entry.id === id);
    const textarea = findAnnotationEditArea(id);
    const note = String(textarea?.value || "").trim();
    if (!item || !note) return showToast(t("content.annotationNeedNote", currentLanguage()));
    item.note = note.slice(0, LIMITS.maxAnnotationNoteLength);
    item.updatedAt = Date.now();
    const wasPending = activeAnnotationBatch.status === A.STATUS.copiedPendingPaste;
    activeAnnotationBatch = A.resetAfterEdit(activeAnnotationBatch);
    await saveActiveAnnotationBatch();
    if (rerender && activeAnnotationBatch) renderAnnotationPanel("");
    renderAnnotationBasket(true);
    if (wasPending) showToast(t("content.annotationChangedAfterCopy", currentLanguage()));
  }

  function findAnnotationEditArea(id) {
    return Array.from(panel?.querySelectorAll?.("[data-annotation-edit]") || [])
      .find((element) => element.dataset.annotationEdit === id) || null;
  }

  async function deleteAnnotation(id) {
    if (!activeAnnotationBatch) return;
    activeAnnotationBatch.items = activeAnnotationBatch.items.filter((item) => item.id !== id);
    annotationRanges.delete(id);
    if (!activeAnnotationBatch.items.length) {
      delete annotationBatches[activeAnnotationBatch.id];
      delete activeAnnotationBatches[activeAnnotationBatch.pageKey];
      activeAnnotationBatch = null;
      await platform.storage.set({ [STORAGE_KEYS.annotationBatches]: annotationBatches, [STORAGE_KEYS.activeAnnotationBatches]: activeAnnotationBatches });
      closeAnnotationPanel();
      clearAnnotationUi();
      showToast(t("content.annotationEmptyAfterDelete", currentLanguage()));
      return;
    }
    activeAnnotationBatch.items = A.sortItems(activeAnnotationBatch.items);
    activeAnnotationBatch = A.resetAfterEdit(activeAnnotationBatch);
    await saveActiveAnnotationBatch();
    renderAnnotationPanel("");
    renderAnnotationBasket(true);
    scheduleAnnotationHighlights();
  }

  function bindAnnotationObservers() {
    if (annotationObserver || !activeAnnotationBatch) return;
    bindAnnotationViewportListeners();
    syncAnnotationPasteListeners();
    annotationObserver = new MutationObserver(scheduleAnnotationMutationHighlights);
    annotationObserver.observe(document.body, { childList: true, subtree: true });
    if (globalThis.ResizeObserver) {
      annotationResizeObserver = new ResizeObserver(scheduleAnnotationHighlights);
      annotationResizeObserver.observe(document.documentElement);
    }
  }

  function scheduleAnnotationHighlights() {
    if (!activeAnnotationBatch || annotationFrame) return;
    annotationFrame = requestAnimationFrame(() => {
      annotationFrame = 0;
      renderAnnotationHighlights();
    });
  }

  function scheduleAnnotationMutationHighlights() {
    if (annotationMutationTimer || !activeAnnotationBatch) return;
    annotationMutationTimer = window.setTimeout(() => {
      annotationMutationTimer = null;
      scheduleAnnotationHighlights();
    }, 100);
  }

  function renderAnnotationHighlights() {
    if (!activeAnnotationBatch) return clearAnnotationUi();
    annotationHighlightLayer.innerHTML = "";
    annotationRectCache = [];
    const fragment = document.createDocumentFragment();
    for (const item of activeAnnotationBatch.items) {
      let range = annotationRanges.get(item.id);
      if (!range || !range.startContainer?.isConnected || A.comparableText(range.toString()) !== A.comparableText(item.quote)) {
        const restored = AR.restoreAnchor(item.anchor);
        range = restored.range;
        item.anchorState = range ? "ready" : "missing";
        item.matchCount = Math.max(item.matchCount || 1, restored.matchCount || 0);
        if (range) annotationRanges.set(item.id, range);
      }
      if (!range) continue;
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 1 && rect.height > 1).map(rectToObject);
      annotationRectCache.push({ annotationId: item.id, rects });
      rects.forEach((rect) => {
        const mark = document.createElement("span");
        mark.className = "annotation-highlight";
        mark.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`;
        fragment.appendChild(mark);
      });
    }
    annotationHighlightLayer.appendChild(fragment);
  }

  function clearAnnotationUi() {
    clearAnnotationBasketTimers();
    annotationBasketExpandedUntil = 0;
    lastLocalAnnotationWrite = null;
    annotationBasket?.classList.add("hidden");
    annotationHighlightLayer && (annotationHighlightLayer.innerHTML = "");
    window.clearTimeout(annotationMutationTimer);
    annotationMutationTimer = null;
    editorDropTarget?.classList.add("hidden");
    annotationRectCache = [];
    annotationObserver?.disconnect();
    annotationObserver = null;
    annotationResizeObserver?.disconnect();
    annotationResizeObserver = null;
    unbindAnnotationViewportListeners();
    unbindAnnotationDragListeners();
    unbindAnnotationPasteListeners();
  }

  function handleAnnotationViewportChange() {
    hideHistoryHint();
    scheduleAnnotationHighlights();
  }

  function bindAnnotationViewportListeners() {
    if (annotationViewportListenersBound) return;
    document.addEventListener("scroll", handleAnnotationViewportChange, true);
    window.addEventListener("resize", handleAnnotationViewportChange, { passive: true });
    annotationViewportListenersBound = true;
  }

  function unbindAnnotationViewportListeners() {
    if (!annotationViewportListenersBound) return;
    document.removeEventListener("scroll", handleAnnotationViewportChange, true);
    window.removeEventListener("resize", handleAnnotationViewportChange);
    annotationViewportListenersBound = false;
  }

  function bindAnnotationDragListeners() {
    if (annotationDragListenersBound) return;
    document.addEventListener("dragover", handleAnnotationDragOver, true);
    document.addEventListener("drop", handleAnnotationDrop, true);
    document.addEventListener("dragend", endAnnotationDrag, true);
    annotationDragListenersBound = true;
  }

  function unbindAnnotationDragListeners() {
    if (!annotationDragListenersBound) return;
    document.removeEventListener("dragover", handleAnnotationDragOver, true);
    document.removeEventListener("drop", handleAnnotationDrop, true);
    document.removeEventListener("dragend", endAnnotationDrag, true);
    annotationDragListenersBound = false;
  }

  function syncAnnotationPasteListeners() {
    if (activeAnnotationBatch?.status === A.STATUS.copiedPendingPaste) {
      if (annotationPasteListenersBound) return;
      document.addEventListener("paste", handleAnnotationPaste, true);
      document.addEventListener("beforeinput", handleAnnotationBeforeInput, true);
      document.addEventListener("input", handleAnnotationInput, true);
      annotationPasteListenersBound = true;
      return;
    }
    unbindAnnotationPasteListeners();
  }

  function unbindAnnotationPasteListeners() {
    if (!annotationPasteListenersBound) return;
    document.removeEventListener("paste", handleAnnotationPaste, true);
    document.removeEventListener("beforeinput", handleAnnotationBeforeInput, true);
    document.removeEventListener("input", handleAnnotationInput, true);
    annotationPasteListenersBound = false;
    pendingPasteSignal = null;
  }

  async function checkAnnotationPageChange() {
    if (hostPageIdentity() === lastKnownHref) return;
    lastKnownHref = hostPageIdentity();
    if (activeAnnotationBatch) await saveActiveAnnotationBatch();
    clearAnnotationUi();
    await loadActiveAnnotationBatch();
  }

  function handleAnnotationBasketDragStart(event) {
    if (!activeAnnotationBatch) return event.preventDefault();
    const info = A.payloadInfo(activeAnnotationBatch, currentLanguage());
    if (info.tooLong) {
      event.preventDefault();
      showToast(t("content.annotationTooLong", currentLanguage()));
      return;
    }
    annotationInteraction = { startedAt: Date.now(), dragged: true, payload: info.text, payloadHash: info.hash };
    bindAnnotationDragListeners();
    event.dataTransfer.setData("text/plain", info.text);
    event.dataTransfer.effectAllowed = "copy";
    const ghost = document.createElement("div");
    ghost.textContent = `${activeAnnotationBatch.items.length}`;
    ghost.style.cssText = "position:fixed;top:-100px;width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:#1d4ed8;color:white;font:bold 15px sans-serif;";
    document.body.appendChild(ghost);
    event.dataTransfer.setDragImage(ghost, 22, 22);
    setTimeout(() => ghost.remove(), 0);
    annotationBasket.classList.add("dragging");
  }

  function handleAnnotationDragOver(event) {
    if (!annotationInteraction?.dragged) return;
    const found = (platform.composer?.hitTest?.(event.clientX, event.clientY)) || AR.editorAtPoint(event.clientX, event.clientY);
    if (!found) {
      annotationDropEditor = null;
      editorDropTarget.classList.add("hidden");
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    annotationDropEditor = found;
    const rect = found.rect || found.root.getBoundingClientRect();
    editorDropTarget.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`;
    editorDropTarget.querySelector("span").textContent = t("content.annotationDrop", { count: activeAnnotationBatch.items.length }, currentLanguage());
    editorDropTarget.classList.remove("hidden");
  }

  async function handleAnnotationDrop(event) {
    if (!annotationInteraction?.dragged || !annotationDropEditor || !activeAnnotationBatch) return;
    event.preventDefault();
    const payload = annotationInteraction.payload;
    activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.injecting, {
      delivery: { method: "drag", payloadHash: annotationInteraction.payloadHash, failureReason: "" }
    });
    await saveActiveAnnotationBatch();
    const result = platform.composer?.insertText
      ? await platform.composer.insertText(payload)
      : await AR.injectAndVerify(annotationDropEditor, payload);
    if (result.ok) {
      activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.injected, { delivery: { method: "drag" } });
      await completeAnnotationBatch(t("content.annotationInserted", currentLanguage()));
    } else {
      await fallbackCopyAnnotation(payload, `verification_failed:${result.adapterId}`);
    }
    endAnnotationDrag();
  }

  function endAnnotationDrag() {
    annotationBasket?.classList.remove("dragging");
    editorDropTarget?.classList.add("hidden");
    annotationDropEditor = null;
    unbindAnnotationDragListeners();
    if (annotationInteraction) setTimeout(() => { annotationInteraction = null; }, 80);
  }

  async function fallbackCopyAnnotation(payload, reason) {
    const copied = await AR.copyTextToClipboard(payload);
    if (copied.ok) {
      activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.copiedPendingPaste, {
        delivery: { method: "clipboard_fallback", payloadHash: A.hashText(payload), failureReason: reason }
      });
      await saveActiveAnnotationBatch();
      syncAnnotationPasteListeners();
      renderAnnotationBasket(true);
      showToast(t("content.annotationFallbackCopied", currentLanguage()));
    } else {
      activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.collecting, { delivery: { failureReason: String(copied.error || reason) } });
      await saveActiveAnnotationBatch();
      syncAnnotationPasteListeners();
      renderAnnotationBasket(true);
      showToast(t("content.annotationFallbackFailed", currentLanguage()));
    }
  }

  async function copyAnnotationBatchManually() {
    if (!activeAnnotationBatch) return;
    const visibleEditor = panel?.querySelector?.(".annotation-edit-area");
    if (visibleEditor) await saveAnnotationEdit(visibleEditor.dataset.annotationEdit, { rerender: false });
    if (!activeAnnotationBatch) return;
    const info = A.payloadInfo(activeAnnotationBatch, currentLanguage());
    if (info.tooLong) return showToast(t("content.annotationTooLong", currentLanguage()));
    const copied = await AR.copyTextToClipboard(info.text);
    if (!copied.ok) return showToast(t("content.annotationCopyFailed", currentLanguage()));
    activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.copiedManual, {
      delivery: { method: "clipboard_manual", payloadHash: info.hash, failureReason: "" }
    });
    const found = AR.likelyEditor();
    await completeAnnotationBatch(found ? t("content.annotationPasteHere", currentLanguage()) : t("content.annotationPasteToAi", currentLanguage()));
  }

  async function completeAnnotationBatch(message) {
    const completed = activeAnnotationBatch;
    await saveActiveAnnotationBatch();
    delete activeAnnotationBatches[completed.pageKey];
    await platform.storage.set({ [STORAGE_KEYS.activeAnnotationBatches]: activeAnnotationBatches });
    activeAnnotationBatch = null;
    annotationRanges.clear();
    closeAnnotationPanel();
    clearAnnotationUi();
    showToast(`${message} ${t("content.annotationHistoryHint", currentLanguage())}`);
  }

  function handleAnnotationPaste(event) {
    if (activeAnnotationBatch?.status !== A.STATUS.copiedPendingPaste) return;
    const pastedText = event.clipboardData?.getData("text/plain") || "";
    pendingPasteSignal = { target: event.target, pastedText, pasteEvent: true, inputType: "insertFromPaste", at: Date.now() };
    setTimeout(checkPendingAnnotationPaste, 0);
  }

  function handleAnnotationBeforeInput(event) {
    if (activeAnnotationBatch?.status !== A.STATUS.copiedPendingPaste || event.inputType !== "insertFromPaste") return;
    pendingPasteSignal = { target: event.target, pastedText: event.data || pendingPasteSignal?.pastedText || "", pasteEvent: Boolean(pendingPasteSignal?.pasteEvent), inputType: event.inputType, at: Date.now() };
  }

  function handleAnnotationInput(event) {
    if (activeAnnotationBatch?.status !== A.STATUS.copiedPendingPaste || event.inputType !== "insertFromPaste") return;
    if (pendingPasteSignal) pendingPasteSignal.target = event.target;
    setTimeout(checkPendingAnnotationPaste, 0);
  }

  async function checkPendingAnnotationPaste() {
    if (!pendingPasteSignal || !activeAnnotationBatch || Date.now() - pendingPasteSignal.at > 1500) return;
    const found = AR.findAdapter(pendingPasteSignal.target);
    if (!found) return;
    const payload = A.buildAnnotationPrompt(activeAnnotationBatch, currentLanguage());
    const editorText = found.adapter.readText(found.root);
    if (!A.matchesPayload({ payload, pastedText: pendingPasteSignal.pastedText, editorText, inputType: pendingPasteSignal.inputType, pasteEvent: pendingPasteSignal.pasteEvent })) return;
    activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.pastedAfterFallback, { delivery: { method: "paste_after_fallback" } });
    pendingPasteSignal = null;
    await completeAnnotationBatch(t("content.annotationPasteComplete", currentLanguage()));
  }

  function rectToObject(rect) {
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height
    };
  }

  function createId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
  }

  function isSelectableTerm(term) {
    if (!term || term.length > LIMITS.maxAnnotationSelectionLength) {
      return false;
    }
    if (/[\u3400-\u9fff]/.test(term)) {
      return term.length >= 1;
    }
    return term.length >= 2;
  }

  function isInsideInlineAi(node) {
    if (!node) {
      return false;
    }
    const root = node.getRootNode?.();
    if (root === shadow) {
      return true;
    }
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    return Boolean(element?.closest?.(`#${ROOT_ID}`));
  }

  function isInsideEditable(node) {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return Boolean(element?.closest?.("input, textarea, select, button, [contenteditable='true'], [contenteditable='']"));
  }

  function setMountRoot(root) {
    uiMountRoot = root || null;
    if (!host || !uiMountRoot) {
      return;
    }
    if (host.parentElement !== uiMountRoot) {
      uiMountRoot.appendChild(host);
    }
  }

  globalThis.InlineAIContentHost = Object.freeze({
    setMountRoot,
    getShadowHost: () => host,
    getPanelState: () => panelState,
    getQuoteChip: () => quoteChip,
    getAnswerSurface: () => answerSurface,
    getInteractionStack: () => interactionStack
  });

})();

(function exposeDshHistoryView(global) {
  function constantsRef() {
    return global.InlineAIConstants;
  }

  function translate(key, params, language) {
    const C = constantsRef();
    return C ? C.t(key, params, language) : key;
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalize(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function snippet(text, length) {
    const clean = normalize(text);
    return clean.length > length ? `${clean.slice(0, length)}...` : clean;
  }

  function formatDateTime(value, language) {
    if (!value) {
      return translate("history.unknownTime", null, language);
    }
    return new Date(value).toLocaleString();
  }

  function renderStoredMarkdown(value) {
    const escaped = escapeHtml(value);
    return `<p>${escaped
      .replace(/```([\s\S]*?)```/g, "<pre><code>$1</code></pre>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\n{2,}/g, "</p><p>")
      .replace(/\n/g, "<br>")}</p>`;
  }

  function buildGroups(memories) {
    const map = new Map();
    Object.values(memories || {})
      .filter((memory) => memory?.saved)
      .forEach((memory) => {
        const key = memory.termKey || normalize(memory.term).toLowerCase();
        const group = map.get(key) || { key, term: memory.term, memories: [], cards: [] };
        group.memories.push(memory);
        (memory.cards || []).forEach((card) => {
          group.cards.push({ ...card, memory });
        });
        map.set(key, group);
      });

    return Array.from(map.values())
      .map((group) => ({
        ...group,
        cards: group.cards.sort((a, b) => (b.savedAt || b.createdAt || 0) - (a.savedAt || a.createdAt || 0)),
        latestMemory: group.memories.sort((a, b) => (b.updatedAt || b.savedAt || 0) - (a.updatedAt || a.savedAt || 0))[0]
      }))
      .sort((a, b) => (b.latestMemory?.updatedAt || b.latestMemory?.savedAt || 0) - (a.latestMemory?.updatedAt || a.latestMemory?.savedAt || 0));
  }

  function searchableText(group) {
    return normalize([
      group.term,
      ...group.memories.flatMap((memory) => [memory.pageTitle, memory.pageUrl, memory.siteHost]),
      ...group.cards.flatMap((card) => [card.query, card.response])
    ].join(" ")).toLowerCase();
  }

  function filterGroups(items, { query = "", scope = "all", activePageUrl = "", activeHost = "" } = {}) {
    const normalizedQuery = normalize(query).toLowerCase();
    return items
      .filter((group) => !normalizedQuery || searchableText(group).includes(normalizedQuery))
      .filter((group) => {
        if (scope === "currentPage") {
          return activePageUrl && group.memories.some((memory) => memory.pageUrl === activePageUrl);
        }
        if (scope === "currentSite") {
          return activeHost && group.memories.some((memory) => memory.siteHost === activeHost);
        }
        if (scope === "global") {
          return group.memories.some((memory) => memory.scope === "all");
        }
        return true;
      });
  }

  function renderCards(cards, language) {
    return `
      <div class="answer-list">
        ${cards.map((card) => `
          <article class="answer-card">
            <header>
              <h3>${escapeHtml(card.kind === "excerpt" ? translate("history.excerptAnswer", null, language) : translate("history.fullAnswer", null, language))}</h3>
              <p class="meta">${escapeHtml(formatDateTime(card.savedAt || card.createdAt || card.memory?.savedAt, language))}</p>
            </header>
            <div class="answer-content">${renderStoredMarkdown(card.response || translate("history.noAnswer", null, language))}</div>
            ${(card.followups || []).map((item) => `
              <section class="followup"><strong>${escapeHtml(item.query || translate("history.followup", null, language))}</strong><div class="answer-content">${renderStoredMarkdown(item.response || "")}</div></section>
            `).join("")}
          </article>
        `).join("")}
      </div>
    `;
  }

  function renderGroup(group, { expanded = false, language = "zh" } = {}) {
    const latest = group.cards[0] || {};
    const memory = latest.memory || group.latestMemory || {};
    return `
      <article class="memory${expanded ? " expanded" : ""}" data-term-key="${escapeHtml(group.key)}">
        <button class="memory-toggle" type="button" data-action="toggle-expand" aria-expanded="${expanded}" aria-label="${escapeHtml(expanded ? translate("history.collapse", null, language) : translate("history.expand", null, language))}">
          <span><strong class="term">${escapeHtml(group.term || "")}</strong><span class="summary-text">${escapeHtml(snippet(latest.response || translate("history.noSummary", null, language), 260))}</span></span>
          <span class="caret" aria-hidden="true">⌄</span>
        </button>
        <p class="meta"><span>${escapeHtml(memory.siteHost || translate("history.unknownSite", null, language))}</span><span>${escapeHtml(formatDateTime(memory.savedAt || latest.createdAt, language))}</span><span>${escapeHtml(translate("history.linkedLocations", { count: group.memories.length }, language))}</span><span>${escapeHtml(translate("history.answerCount", { count: group.cards.length }, language))}</span></p>
        ${expanded ? `<div class="memory-body">${renderCards(group.cards, language)}<div class="card-actions"><button class="button" type="button" data-action="copy-group">${escapeHtml(translate("history.copy", null, language))}</button><button class="button" type="button" data-action="delete-group">${escapeHtml(translate("history.delete", null, language))}</button></div></div>` : ""}
      </article>
    `;
  }

  function annotationSearchText(batch, language) {
    const A = global.InlineAIAnnotations;
    const payload = A ? A.buildAnnotationPrompt(batch, language) : "";
    return normalize([batch.pageTitle, batch.pageUrl, batch.siteHost, payload, ...(batch.items || []).flatMap((item) => [item.quote, item.note])].join(" ")).toLowerCase();
  }

  function renderAnnotationBatch(batch, { expanded = false, language = "zh" } = {}) {
    const A = global.InlineAIAnnotations;
    const payload = A ? A.buildAnnotationPrompt(batch, language) : "";
    return `<article class="memory${expanded ? " expanded" : ""}" data-batch-id="${escapeHtml(batch.id)}">
      <button class="memory-toggle" type="button" data-action="toggle-annotation" aria-expanded="${expanded}" aria-label="${escapeHtml(expanded ? translate("history.collapse", null, language) : translate("history.expand", null, language))}">
        <span><strong class="term">${escapeHtml(batch.pageTitle || batch.siteHost || batch.pageUrl)}</strong><span class="summary-text">${escapeHtml(snippet(payload, 280))}</span></span>
        <span class="caret" aria-hidden="true">⌄</span>
      </button>
      <p class="meta"><span>${escapeHtml(batch.siteHost || translate("history.unknownSite", null, language))}</span><span>${escapeHtml(formatDateTime(batch.updatedAt || batch.createdAt, language))}</span><span class="badge">${escapeHtml(translate(A ? A.statusLabelKey(batch.status) : "history.annotationStatus", null, language))}</span><span>${batch.items.length}</span></p>
      ${expanded ? `<div class="memory-body"><div class="annotation-items">${batch.items.map((item, index) => `<article class="annotation-item"><strong>${index + 1}</strong><blockquote>${escapeHtml(item.quote)}</blockquote><p>${escapeHtml(item.note)}</p></article>`).join("")}</div><div class="card-actions"><button class="button" type="button" data-action="copy-annotation">${escapeHtml(translate("history.copy", null, language))}</button><button class="button danger" type="button" data-action="delete-annotation-batch">${escapeHtml(translate("history.delete", null, language))}</button></div></div>` : ""}
    </article>`;
  }

  function groupToText(group, language) {
    return [
      translate("history.term", { term: group.term }, language),
      translate("history.source", { source: group.latestMemory?.pageTitle || group.latestMemory?.pageUrl || "" }, language),
      "",
      ...group.cards.map((card) => [
        card.kind === "excerpt" ? translate("history.excerptAnswer", null, language) : translate("history.fullAnswer", null, language),
        card.response || "",
        ...(card.followups || []).flatMap((item) => [
          translate("history.followupLabel", { query: item.query || "" }, language),
          translate("history.answerLabel", { answer: item.response || "" }, language)
        ])
      ].join("\n"))
    ].join("\n\n");
  }

  global.InlineAIHistoryView = Object.freeze({
    buildGroups,
    filterGroups,
    renderGroup,
    renderCards,
    renderAnnotationBatch,
    renderStoredMarkdown,
    groupToText,
    annotationSearchText,
    searchableText,
    snippet,
    normalize,
    formatDateTime,
    escapeHtml
  });
})(globalThis);

var React = require('react');

var LOOK_HERE_SETTINGS_LOCALE_NS = 'settings.lookHere';

var lookHereSettingsLocales = {
  zh: {
    cardTitle: '喏这里',
    cardDescription: '划词解释、追问、保存记忆与批注。设置项继承 Chrome 版语义。',
    expand: '展开设置',
    collapse: '收起设置',
    unsaved: '未保存',
    discard: '取消',
    save: '保存',
    saving: '保存中…',
    saveFailed: '保存失败',
    modelLabel: '回答模型',
    modelHint: 'Quick Explain 使用的模型；留空则跟随当前会话。',
    modelFollowSession: '跟随当前会话',
    modelLoading: '模型列表加载中…',
    modelListFailed: '模型列表获取失败（可手动输入模型 ID）',
    modelManualPlaceholder: '手动输入模型 ID',
    languageLabel: '语言',
    languageHint: '界面与默认解释提示的语言。',
    promptLabel: '默认解释 Prompt',
    promptHint: '随语言自动生成（与 Chrome 版一致）。',
    contextLabel: '附带页面上下文',
    contextHint: '解释时附带选中词周围的上下文。',
    priorityLabel: '划词手势',
    priorityExplanationFirst: '提问优先（短按直接解释 · 长按自定义提问）',
    priorityAnnotationFirst: '批注优先（短按自定义提问或批注 · 长按快速解释）',
    priorityHint: '点击选区圆点的短按与长按行为。',
    themeLabel: '主题色',
    themeHint: '高亮与圆点的主题色。',
    helpLabel: '帮助',
    helpText: '选中会话文字：短按圆点解释、长按提问；可追问并保存；批注可暂存到批注篮并拖入输入框（不会自动发送）。'
  },
  en: {
    cardTitle: 'Look Here',
    cardDescription: 'Selection explanations, follow-ups, saved memories and annotations. Settings keep the Chrome version semantics.',
    expand: 'Expand settings',
    collapse: 'Collapse settings',
    unsaved: 'Unsaved',
    discard: 'Discard',
    save: 'Save',
    saving: 'Saving…',
    saveFailed: 'Save failed',
    modelLabel: 'Answer model',
    modelHint: 'Model used for Quick Explain; leave empty to follow the current session.',
    modelFollowSession: 'Follow the current session',
    modelLoading: 'Loading models…',
    modelListFailed: 'Model list unavailable (you can type a model id)',
    modelManualPlaceholder: 'Type a model id',
    languageLabel: 'Language',
    languageHint: 'Language of the UI and the default explanation prompt.',
    promptLabel: 'Default explanation prompt',
    promptHint: 'Derived from the language (same as the Chrome version).',
    contextLabel: 'Include page context',
    contextHint: 'Send the surrounding context of the selected term with each explanation.',
    priorityLabel: 'Selection gesture',
    priorityExplanationFirst: 'Question first (short press explains · long press custom ask)',
    priorityAnnotationFirst: 'Annotation first (short press custom ask or annotate · long press explains)',
    priorityHint: 'What the selection dot does on short and long press.',
    themeLabel: 'Theme color',
    themeHint: 'Theme color of highlights and the selection dot.',
    helpLabel: 'Help',
    helpText: 'Select conversation text: short-press the dot to explain, long-press to ask. Follow up and save answers; annotations batch into the basket and drop into the composer without auto-sending.'
  }
};

function lookHereDefaultQuestionFor(language) {
  var C = globalThis.InlineAIConstants;
  return C ? C.getDefaultQuestion(language || 'auto') : '';
}

function lookHereMirrorSettings(value) {
  return {
    language: value.language,
    defaultQuestion: value.defaultQuestion,
    includePageContext: value.includePageContext,
    selectionActionPriority: value.selectionActionPriority,
    highlightColor: value.highlightColor
  };
}

function lookHereThemePresets() {
  var C = globalThis.InlineAIConstants;
  return (C && C.THEME_COLORS) || [];
}

function registerSettingsCard(ctx) {
  var scope = null;
  if (ctx && ctx.settingsScope) {
    try {
      scope = ctx.settingsScope.bind({ namespace: 'look-here' });
    } catch (_) {
      scope = null;
    }
  }

  var store = {
    getSnapshot: function () {
      if (!scope) return { status: 'unavailable', value: null };
      return scope.getSnapshot();
    },
    subscribe: function (listener) {
      if (!scope) return function () {};
      return scope.subscribe(listener);
    }
  };

  var controller = {
    setField: function (field, value) {
      if (!scope) return Promise.resolve();
      return scope.set(field, value).catch(function () {});
    },
    mirror: function (value) {
      var C = globalThis.InlineAIConstants;
      var adapter = globalThis.DshStorageAdapter;
      if (!C || !adapter || !value) return;
      adapter.set({ [C.STORAGE_KEYS.settings]: lookHereMirrorSettings(value) });
    },
    inject: function () {
      return { hooks: { lookHereCard: store } };
    }
  };

  var field = function (props, label, hint, control) {
    return React.createElement('div', { className: 'look-here-field' },
      React.createElement('label', { className: 'look-here-field-label' }, label),
      control,
      hint ? React.createElement('p', { className: 'look-here-field-hint' }, hint) : null
    );
  };

  var SettingsCard = function SettingsCard(props) {
    var t = props.t || function (key) { return key; };
    var snapshot = props.useLookHereCard(function (s) { return s; });
    var resolved = snapshot && snapshot.value;
    var [open, setOpen] = React.useState(false);
    var [draft, setDraft] = React.useState(null);
    var [saved, setSaved] = React.useState(null);
    var [saving, setSaving] = React.useState(false);
    var [failed, setFailed] = React.useState(false);
    var [modelCatalog, setModelCatalog] = React.useState(null);
    var [providerModels, setProviderModels] = React.useState(null);
    React.useEffect(function () {
      if (resolved) {
        setDraft(Object.assign({}, resolved));
        setSaved(Object.assign({}, resolved));
      }
    }, [resolved]);
    React.useEffect(function () {
      if (!open) return;
      var client = globalThis.QuickExplainClient;
      if (!client) return;
      client.call('quick/models', {}).then(function (result) {
        if (result && result.ok && result.value && Array.isArray(result.value.providers)) {
          setModelCatalog(result.value);
        }
      }).catch(function () {
        setModelCatalog({ providers: [] });
      });
    }, [open]);
    React.useEffect(function () {
      var provider = draft && draft.modelProvider;
      if (!open || !provider) {
        setProviderModels(null);
        return;
      }
      setProviderModels(null);
      var client = globalThis.QuickExplainClient;
      if (!client) return;
      client.call('quick/models', { provider }).then(function (result) {
        if (result && result.ok && result.value && Array.isArray(result.value.models)) {
          setProviderModels(result.value.models);
        } else {
          setProviderModels([]);
        }
      }).catch(function () {
        setProviderModels([]);
      });
    }, [open, draft && draft.modelProvider]);

    var dirty = Boolean(draft && saved && JSON.stringify(draft) !== JSON.stringify(saved));
    var presets = lookHereThemePresets();
    var update = function (nextField, nextValue) {
      var next = Object.assign({}, draft, { [nextField]: nextValue });
      if (nextField === 'language') {
        next.defaultQuestion = lookHereDefaultQuestionFor(nextValue);
      }
      setDraft(next);
      setFailed(false);
    };
    var save = function () {
      if (!draft || !saved || saving) return;
      setSaving(true);
      var pending = [];
      Object.keys(draft).forEach(function (key) {
        if (JSON.stringify(draft[key]) !== JSON.stringify(saved[key])) {
          pending.push(controller.setField(key, draft[key]));
        }
      });
      controller.mirror(draft);
      Promise.all(pending).then(function () {
        setSaved(Object.assign({}, draft));
        setSaving(false);
        setFailed(false);
      }).catch(function () {
        setSaving(false);
        setFailed(true);
      });
    };
    var discard = function () {
      setDraft(Object.assign({}, saved));
      setFailed(false);
    };

    var header = React.createElement('button', {
      type: 'button',
      className: 'look-here-card-header',
      'aria-expanded': open,
      'aria-label': t(open ? 'collapse' : 'expand') + ': ' + t('cardTitle'),
      onClick: function () { setOpen(!open); }
    },
      React.createElement('span', { className: 'look-here-card-head-text' },
        React.createElement('span', { className: 'look-here-card-name' }, t('cardTitle')),
        React.createElement('span', { className: 'look-here-card-desc' }, t('cardDescription'))
      ),
      dirty ? React.createElement('span', { className: 'look-here-card-unsaved' }, t('unsaved')) : null,
      React.createElement('span', { className: 'look-here-card-chevron' + (open ? ' look-here-chevron-open' : '') }, '▾')
    );

    if (!draft) {
      return React.createElement('div', { className: 'look-here-settings-card' }, header);
    }

    var body = React.createElement('div', { className: 'look-here-card-body' },
      field(props, t('modelLabel'), t('modelHint'),
        React.createElement('div', { className: 'look-here-model-row' },
          React.createElement('select', {
            className: 'look-here-select',
            value: draft.modelProvider || '',
            onChange: function (event) { update('modelProvider', event.target.value); }
          },
            React.createElement('option', { value: '' }, t('modelFollowSession')),
            ((modelCatalog && modelCatalog.providers) || []).map(function (item) {
              return React.createElement('option', { key: item.id, value: item.id }, item.name || item.id);
            })
          ),
          draft.modelProvider
            ? (providerModels && providerModels.length
                ? React.createElement('select', {
                    className: 'look-here-select',
                    value: draft.model || '',
                    onChange: function (event) { update('model', event.target.value); }
                  },
                    React.createElement('option', { value: '' }, t('modelFollowSession')),
                    providerModels.map(function (item) {
                      return React.createElement('option', { key: item.id, value: item.id }, item.name || item.id);
                    })
                  )
                : (providerModels === null
                    ? React.createElement('p', { className: 'look-here-field-hint' }, t('modelLoading'))
                    : React.createElement('input', {
                        className: 'look-here-input',
                        type: 'text',
                        value: draft.model || '',
                        placeholder: t('modelManualPlaceholder'),
                        onChange: function (event) { update('model', event.target.value.trim()); }
                      })))
            : null
        )
      ),
      field(props, t('priorityLabel'), t('priorityHint'),
        React.createElement('div', { className: 'look-here-radio-group' },
          React.createElement('label', { className: 'look-here-radio' },
            React.createElement('input', {
              type: 'radio',
              name: 'look-here-priority',
              checked: draft.selectionActionPriority === 'explanationFirst',
              onChange: function () { update('selectionActionPriority', 'explanationFirst'); }
            }),
            ' ' + t('priorityExplanationFirst')
          ),
          React.createElement('label', { className: 'look-here-radio' },
            React.createElement('input', {
              type: 'radio',
              name: 'look-here-priority',
              checked: draft.selectionActionPriority === 'annotationFirst',
              onChange: function () { update('selectionActionPriority', 'annotationFirst'); }
            }),
            ' ' + t('priorityAnnotationFirst')
          )
        )
      ),
      field(props, t('languageLabel'), t('languageHint'),
        React.createElement('select', {
          className: 'look-here-select',
          value: draft.language,
          onChange: function (event) { update('language', event.target.value); }
        },
          React.createElement('option', { value: 'auto' }, 'auto'),
          React.createElement('option', { value: 'zh' }, '中文'),
          React.createElement('option', { value: 'en' }, 'English')
        )
      ),
      field(props, t('promptLabel'), t('promptHint'),
        React.createElement('input', {
          className: 'look-here-input',
          type: 'text',
          value: draft.defaultQuestion,
          onChange: function () {
            setDraft(Object.assign({}, draft, { defaultQuestion: lookHereDefaultQuestionFor(draft.language) }));
          }
        })
      ),
      field(props, t('contextLabel'), t('contextHint'),
        React.createElement('label', { className: 'look-here-checkbox' },
          React.createElement('input', {
            type: 'checkbox',
            checked: !!draft.includePageContext,
            onChange: function (event) { update('includePageContext', event.target.checked); }
          }),
          ' ' + t('contextLabel')
        )
      ),
      field(props, t('themeLabel'), t('themeHint'),
        React.createElement('div', { className: 'look-here-swatches' },
          presets.map(function (preset) {
            return React.createElement('button', {
              key: preset.value,
              type: 'button',
              className: 'look-here-swatch' + (draft.highlightColor === preset.value ? ' look-here-swatch-active' : ''),
              style: { background: preset.value },
              'aria-label': preset.value,
              onClick: function () { update('highlightColor', preset.value); }
            });
          })
        )
      ),
      React.createElement('div', { className: 'look-here-help' },
        React.createElement('strong', null, t('helpLabel') + '：'),
        ' ' + t('helpText')
      ),
      React.createElement('div', { className: 'look-here-card-footer' },
        failed ? React.createElement('p', { className: 'look-here-card-failed', role: 'status' }, t('saveFailed')) : null,
        React.createElement('button', {
          type: 'button',
          className: 'look-here-card-discard',
          disabled: !dirty || saving,
          onClick: discard
        }, t('discard')),
        React.createElement('button', {
          type: 'button',
          className: 'look-here-card-save',
          disabled: !dirty || saving,
          onClick: save
        }, t(saving ? 'saving' : 'save'))
      )
    );

    return React.createElement('div', { className: 'look-here-settings-card' + (open ? ' look-here-card-open' : '') },
      header,
      open ? body : null
    );
  };

  var css = [
    '.look-here-settings-card{border:1px solid rgba(127,127,127,.22);border-radius:12px;background:transparent;overflow:hidden;font-size:13px}',
    '.look-here-card-header{display:flex;width:100%;align-items:center;gap:10px;padding:12px 14px;border:0;background:transparent;font:inherit;color:inherit;cursor:pointer;text-align:left}',
    '.look-here-card-header:hover{background:rgba(127,127,127,.06)}',
    '.look-here-card-head-text{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}',
    '.look-here-card-name{font-size:14px;font-weight:600}',
    '.look-here-card-desc{opacity:.65;font-size:12px}',
    '.look-here-card-unsaved{padding:2px 8px;border-radius:999px;background:rgba(245,158,11,.16);color:#b45309;font-size:11px;flex:none}',
    '.look-here-card-chevron{flex:none;transition:transform .15s ease;opacity:.6}',
    '.look-here-card-chevron.look-here-chevron-open{transform:rotate(180deg)}',
    '.look-here-card-body{display:flex;flex-direction:column;gap:14px;padding:4px 14px 14px;border-top:1px solid rgba(127,127,127,.14)}',
    '.look-here-field{display:flex;flex-direction:column;gap:6px}',
    '.look-here-field-label{font-weight:600;font-size:12px}',
    '.look-here-field-hint{margin:0;opacity:.6;font-size:12px}',
    '.look-here-select,.look-here-input{max-width:420px;padding:6px 8px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;font:inherit;color:inherit}',
    '.look-here-model-row{display:flex;flex-direction:column;gap:6px}',
    '.look-here-checkbox,.look-here-radio{display:inline-flex;align-items:center;gap:6px;max-width:460px}',
    '.look-here-radio-group{display:flex;flex-direction:column;gap:6px}',
    '.look-here-swatches{display:flex;gap:8px}',
    '.look-here-swatch{width:26px;height:26px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0}',
    '.look-here-swatch-active{outline:2px solid rgba(127,127,127,.6);outline-offset:2px}',
    '.look-here-actions{display:flex;gap:8px;flex-wrap:wrap}',
    '.look-here-button{padding:6px 12px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;font:inherit;cursor:pointer;color:inherit;white-space:nowrap}',
    '.look-here-help{opacity:.75;font-size:12px;max-width:560px}',
    '.look-here-card-footer{display:flex;align-items:center;justify-content:flex-end;gap:8px}',
    '.look-here-card-failed{margin:0;color:#b42318;font-size:12px}',
    '.look-here-card-discard,.look-here-card-save{padding:6px 14px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;font:inherit;font-size:13px;cursor:pointer;color:inherit;white-space:nowrap}',
    '.look-here-card-save{background:#2563eb;border-color:#2563eb;color:#fff}',
    '.look-here-card-discard:disabled,.look-here-card-save:disabled{opacity:.45;cursor:default}'
  ].join('\n');

  var installStyles = function () {
    var tag = document.createElement('style');
    tag.textContent = css;
    document.head.appendChild(tag);
    return function () { tag.remove(); };
  };

  return {
    localeNs: LOOK_HERE_SETTINGS_LOCALE_NS,
    locales: lookHereSettingsLocales,
    controller,
    register: function (slots) {
      if (ctx && ctx.effect) {
        ctx.effect(installStyles, 'look-here: settings card styles');
      }
      slots.inject('settings.plugin.item', function* () {
        yield slots.register({
          name: 'settings.plugin.item',
          key: 'look-here',
          locale: LOOK_HERE_SETTINGS_LOCALE_NS,
          inject: function () { return controller.inject(); }
        }, SettingsCard);
      });
    }
  };
}

var lookHereSettingsCardModule = { registerSettingsCard, lookHereMirrorSettings, lookHereDefaultQuestionFor };
if (typeof exports !== 'undefined') {
  exports.lookHereSettingsCardModule = lookHereSettingsCardModule;
}

var React = require('react');

(function exposeDshHistorySurface(global) {
  var store = {
    open: false,
    tab: 'explanations',
    scope: 'all',
    query: '',
    expanded: [],
    memories: {},
    annotationBatches: {},
    activeAnnotationBatches: {},
    settings: null,
    status: '',
    listeners: new Set(),
    subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
    emit() { this.listeners.forEach((fn) => fn()); },
    update(patch) {
      Object.assign(this, patch);
      this.emit();
    },
    toggleExpanded(key) {
      const index = this.expanded.indexOf(key);
      if (index >= 0) this.expanded.splice(index, 1);
      else this.expanded.push(key);
      this.emit();
    },
    isExpanded(key) { return this.expanded.includes(key); },
    async refresh() {
      const C = global.InlineAIConstants;
      const adapter = global.DshStorageAdapter;
      const platform = global.InlineAPlatform && global.InlineAPlatform.current ? global.InlineAPlatform.current() : null;
      if (!C || !adapter || !platform) return;
      const stored = await adapter.get([
        C.STORAGE_KEYS.settings,
        C.STORAGE_KEYS.memories,
        C.STORAGE_KEYS.annotationBatches,
        C.STORAGE_KEYS.activeAnnotationBatches
      ]);
      this.update({
        settings: C.mergeSettings(stored[C.STORAGE_KEYS.settings]),
        memories: C.normalizeMemoryCards(stored[C.STORAGE_KEYS.memories] || {}),
        annotationBatches: stored[C.STORAGE_KEYS.annotationBatches] || {},
        activeAnnotationBatches: stored[C.STORAGE_KEYS.activeAnnotationBatches] || {}
      });
    }
  };

  function currentLanguage() {
    const C = global.InlineAIConstants;
    if (!C) return 'zh';
    return C.getEffectiveLanguage(store.settings || {});
  }

  function currentDocument() {
    const platform = global.InlineAPlatform && global.InlineAPlatform.current ? global.InlineAPlatform.current() : null;
    const doc = platform && platform.context ? platform.context.currentDocument() : null;
    return doc || { url: location.href, host: location.hostname };
  }

  function currentPlatform() {
    return global.InlineAPlatform && global.InlineAPlatform.current ? global.InlineAPlatform.current() : null;
  }

  function platformStorage() {
    return currentPlatform() ? currentPlatform().storage : null;
  }

  async function persist(values) {
    const storage = platformStorage();
    if (storage) {
      await storage.set(values);
    }
    await store.refresh();
  }

  async function copyText(text, message) {
    try {
      await navigator.clipboard.writeText(text);
      store.update({ status: message });
      window.clearTimeout(copyText.timer);
      copyText.timer = window.setTimeout(() => store.update({ status: '' }), 2000);
    } catch (_) {
      store.update({ status: String(_ || 'copy failed') });
    }
  }

  function openSessionFromPageUrl(pageUrl) {
    const match = /^dsh-session:(.+)$/.exec(String(pageUrl || ''));
    if (!match) return false;
    const ctx = global.__LOOK_HERE_DSH_CONTEXT__;
    const sessions = ctx && ctx.get ? ctx.get('sessions') : null;
    if (!sessions || typeof sessions.open !== 'function') return false;
    try {
      sessions.open(match[1]);
      store.update({ open: false });
      return true;
    } catch (_) {
      return false;
    }
  }

  async function handleAction(event) {
    const button = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
    if (!button) return;
    const C = global.InlineAIConstants;
    const A = global.InlineAIAnnotations;
    const language = currentLanguage();
    if (store.tab === 'annotations') {
      const batchId = button.closest('[data-batch-id]')?.dataset?.batchId;
      const batch = batchId ? store.annotationBatches[batchId] : null;
      if (!batch) return;
      const action = button.dataset.action;
      if (action === 'toggle-annotation') {
        store.toggleExpanded(batch.id);
      } else if (action === 'copy-annotation') {
        await copyText(A.buildAnnotationPrompt(batch, language), C.t('history.copied', null, language));
      } else if (action === 'delete-annotation-batch') {
        if (!window.confirm(C.t('history.annotationDeleteConfirm', null, language))) return;
        const batches = { ...store.annotationBatches };
        const active = { ...store.activeAnnotationBatches };
        delete batches[batch.id];
        Object.keys(active).forEach((key) => {
          if (active[key] === batch.id) delete active[key];
        });
        await persist({
          [C.STORAGE_KEYS.annotationBatches]: batches,
          [C.STORAGE_KEYS.activeAnnotationBatches]: active
        });
      }
      return;
    }
    const groupKey = button.closest('[data-term-key]')?.dataset?.termKey;
    const groups = buildGroupsForRender();
    const group = groups.find((item) => item.key === groupKey);
    if (!group) return;
    const action = button.dataset.action;
    if (action === 'toggle-expand') {
      store.toggleExpanded(group.key);
    } else if (action === 'copy-group') {
      await copyText(global.InlineAIHistoryView.groupToText(group, language), C.t('history.copied', null, language));
    } else if (action === 'delete-group') {
      if (!window.confirm(C.t('history.deleteConfirm', { term: group.term }, language))) return;
      const memories = { ...store.memories };
      group.memories.forEach((memory) => delete memories[memory.id]);
      store.expanded = store.expanded.filter((key) => key !== group.key);
      await persist({ [C.STORAGE_KEYS.memories]: memories });
    }
  }

  function buildGroupsForRender() {
    const view = global.InlineAIHistoryView;
    if (!view) return [];
    const doc = currentDocument();
    return view.filterGroups(view.buildGroups(store.memories), {
      query: store.query,
      scope: store.scope,
      activePageUrl: doc.url,
      activeHost: doc.host
    });
  }

  function buildAnnotationBatchesForRender() {
    const view = global.InlineAIHistoryView;
    const A = global.InlineAIAnnotations;
    const query = view.normalize(store.query).toLowerCase();
    return Object.values(store.annotationBatches)
      .map((batch) => A.normalizeBatch(batch))
      .filter((batch) => !query || view.annotationSearchText(batch, currentLanguage()).includes(query))
      .sort((left, right) => (right.updatedAt || right.createdAt) - (left.updatedAt || left.createdAt));
  }

  function renderListHtml() {
    const view = global.InlineAIHistoryView;
    const C = global.InlineAIConstants;
    const language = currentLanguage();
    if (!view) return '';
    if (store.tab === 'annotations') {
      const batches = buildAnnotationBatchesForRender();
      if (!batches.length) return `<p class="empty">${view.escapeHtml(C.t('history.annotationEmpty', null, language))}</p>`;
      return batches.map((batch) => view.renderAnnotationBatch(batch, {
        expanded: store.isExpanded(batch.id),
        language
      })).join('');
    }
    const groups = buildGroupsForRender();
    if (!groups.length) return `<p class="empty">${view.escapeHtml(C.t('history.empty', null, language))}</p>`;
    return groups.map((group) => view.renderGroup(group, {
      expanded: store.isExpanded(group.key),
      language
    })).join('');
  }

  var HistorySurface = function HistorySurface() {
    var [, force] = React.useState(0);
    React.useEffect(function () {
      return store.subscribe(function () { force(function (v) { return v + 1; }); });
    }, []);
    if (!store.open) return null;
    const C = global.InlineAIConstants;
    const language = currentLanguage();
    const t = (key, params) => C.t(key, params, language);
    const scopeChips = [
      ['all', t('history.filterAll')],
      ['currentPage', t('history.filterCurrentPage')],
      ['currentSite', t('history.filterCurrentSite')],
      ['global', t('history.filterGlobal')]
    ];
    return React.createElement('div', { className: 'look-here-history-surface', role: 'dialog', 'aria-label': t('history.title') },
      React.createElement('div', { className: 'look-here-history-header' },
        React.createElement('h3', null, t('history.title')),
        React.createElement('button', {
          type: 'button',
          className: 'look-here-history-close',
          'aria-label': t('content.close'),
          onClick: function () { store.update({ open: false }); }
        }, '×')
      ),
      React.createElement('div', { className: 'look-here-history-tabs' },
        ['explanations', 'annotations'].map(function (tab) {
          return React.createElement('button', {
            key: tab,
            type: 'button',
            className: 'look-here-history-tab' + (store.tab === tab ? ' active' : ''),
            onClick: function () { store.update({ tab, expanded: [] }); }
          }, t(tab === 'annotations' ? 'history.tabAnnotations' : 'history.tabExplanations'));
        })
      ),
      store.tab === 'explanations'
        ? React.createElement('div', { className: 'look-here-history-pills' },
            scopeChips.map(function ([value, label]) {
              return React.createElement('button', {
                key: value,
                type: 'button',
                className: 'look-here-history-pill' + (store.scope === value ? ' active' : ''),
                onClick: function () { store.update({ scope: value }); }
              }, label);
            })
          )
        : null,
      React.createElement('input', {
        className: 'look-here-history-search',
        type: 'search',
        placeholder: t(store.tab === 'annotations' ? 'history.annotationSearchPlaceholder' : 'history.searchPlaceholder'),
        value: store.query,
        onChange: function (event) { store.update({ query: event.target.value }); }
      }),
      store.status ? React.createElement('p', { className: 'look-here-history-status' }, store.status) : null,
      React.createElement('div', {
        className: 'look-here-history-list',
        onClick: handleAction,
        dangerouslySetInnerHTML: { __html: renderListHtml() }
      })
    );
  };

  var onboardingSteps = {
    zh: [
      '在会话中选中一段文字，出现圆点。',
      '短按圆点：立即解释选中内容。',
      '长按圆点约半秒：打开提问输入框。',
      '可以追问、重试，并把回答保存为记忆。',
      '批注会暂存到批注篮，可打开抽屉编辑。',
      '把批注篮拖入输入框，内容进入草稿（不会自动发送）。'
    ],
    en: [
      'Select text in the conversation to reveal the dot.',
      'Short-press the dot: explain the selection immediately.',
      'Long-press the dot (~0.5s): open the question composer.',
      'Follow up, retry, and save answers as memories.',
      'Annotations batch into the basket; open the drawer to edit.',
      'Drag the basket into the composer: the content enters the draft (never auto-sent).'
    ]
  };

  var OnboardingSurface = function OnboardingSurface() {
    var [, force] = React.useState(0);
    React.useEffect(function () {
      return store.subscribe(function () { force(function (v) { return v + 1; }); });
    }, []);
    if (!store.onboardingOpen) return null;
    const steps = onboardingSteps[currentLanguage() === 'en' ? 'en' : 'zh'];
    return React.createElement('div', { className: 'look-here-history-surface look-here-onboarding', role: 'dialog' },
      React.createElement('div', { className: 'look-here-history-header' },
        React.createElement('h3', null, '喏这里'),
        React.createElement('button', {
          type: 'button',
          className: 'look-here-history-close',
          onClick: function () { store.update({ onboardingOpen: false }); }
        }, '×')
      ),
      React.createElement('ol', { className: 'look-here-onboarding-steps' },
        steps.map(function (step, index) {
          return React.createElement('li', { key: index }, step);
        })
      )
    );
  };

  var installStyles = function () {
    const css = [
      '.look-here-history-surface{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:min(680px,calc(100vw - 32px));max-height:min(80vh,760px);display:flex;flex-direction:column;gap:10px;padding:16px;border-radius:14px;background:#fff;color:#1f2937;box-shadow:0 24px 64px rgba(15,23,42,.25);z-index:2147483000;pointer-events:auto;font:14px/1.5 ui-sans-serif,system-ui,sans-serif;overflow:hidden}',
      '.look-here-history-header{display:flex;align-items:center;justify-content:space-between}',
      '.look-here-history-header h3{margin:0;font-size:16px}',
      '.look-here-history-close{border:0;background:transparent;font-size:20px;cursor:pointer;color:inherit;padding:0 4px}',
      '.look-here-history-tabs{display:flex;gap:8px}',
      '.look-here-history-tab,.look-here-history-pill{padding:5px 12px;border-radius:999px;border:1px solid rgba(31,41,55,.16);background:transparent;cursor:pointer;font:inherit;color:inherit}',
      '.look-here-history-tab.active,.look-here-history-pill.active{background:#2563eb;border-color:#2563eb;color:#fff}',
      '.look-here-history-pills{display:flex;gap:8px;flex-wrap:wrap}',
      '.look-here-history-search{padding:7px 10px;border-radius:10px;border:1px solid rgba(31,41,55,.16);font:inherit}',
      '.look-here-history-status{margin:0;color:#1d4ed8;font-size:13px}',
      '.look-here-history-list{overflow:auto;flex:1;min-height:0}',
      '.look-here-history-list .memory{border:1px solid rgba(31,41,55,.14);border-radius:10px;margin-bottom:8px;padding:8px 12px}',
      '.look-here-history-list .memory-toggle{display:flex;width:100%;justify-content:space-between;align-items:center;border:0;background:transparent;font:inherit;cursor:pointer;text-align:left;color:inherit;gap:8px}',
      '.look-here-history-list .term{font-size:14px}',
      '.look-here-history-list .summary-text{display:block;opacity:.65;font-size:12px}',
      '.look-here-history-list .meta{display:flex;gap:10px;flex-wrap:wrap;opacity:.6;font-size:12px;margin:4px 0 0}',
      '.look-here-history-list .caret{transform:rotate(0deg);transition:transform .15s ease}',
      '.look-here-history-list .memory.expanded .caret{transform:rotate(180deg)}',
      '.look-here-history-list .memory-body{margin-top:8px;border-top:1px solid rgba(31,41,55,.1);padding-top:8px}',
      '.look-here-history-list .answer-card{margin-bottom:8px}',
      '.look-here-history-list .answer-card h3{margin:0 0 2px;font-size:13px}',
      '.look-here-history-list .answer-content{font-size:13px}',
      '.look-here-history-list .answer-content p{margin:4px 0}',
      '.look-here-history-list .answer-content pre{background:#f6f8fb;border-radius:8px;padding:8px;overflow:auto}',
      '.look-here-history-list .followup{border-left:3px solid rgba(37,99,235,.4);padding-left:8px;margin:6px 0}',
      '.look-here-history-list .annotation-item{margin-bottom:8px}',
      '.look-here-history-list .annotation-item blockquote{margin:4px 0;border-left:3px solid rgba(37,99,235,.4);padding-left:8px;opacity:.8}',
      '.look-here-history-list .card-actions{display:flex;gap:8px;margin-top:6px}',
      '.look-here-history-list .button{padding:4px 10px;border-radius:8px;border:1px solid rgba(31,41,55,.16);background:transparent;font:inherit;font-size:12px;cursor:pointer;color:inherit}',
      '.look-here-history-list .button.danger{color:#b42318;border-color:rgba(180,35,24,.35)}',
      '.look-here-history-list .empty{opacity:.6}',
      '.look-here-onboarding-steps{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:8px}',
      '.look-here-onboarding{width:min(520px,calc(100vw - 32px))}'
    ].join('\n');
    const tag = document.createElement('style');
    tag.textContent = css;
    document.head.appendChild(tag);
    return function () { tag.remove(); };
  };

  global.DshHistorySurface = Object.freeze({
    open(tab) {
      store.update({ open: true, tab: tab === 'annotations' ? 'annotations' : 'explanations' });
      store.refresh();
    },
    close() {
      store.update({ open: false });
    },
    openOnboarding() {
      store.update({ onboardingOpen: true });
    },
    register(slots, ctx) {
      if (ctx && ctx.effect) {
        ctx.effect(installStyles, 'look-here: history surface styles');
        ctx.effect(function () {
          const storage = platformStorage();
          if (!storage) return;
          const unsubscribe = storage.onChanged(function () {
            if (store.open) store.refresh();
          });
          return unsubscribe;
        }, 'look-here: history storage sync');
      }
      slots.inject('shell.overlay', () => slots.register(
        { name: 'shell.overlay', id: 'look-here-history', order: 200 },
        HistorySurface,
      ));
      slots.inject('shell.overlay', () => slots.register(
        { name: 'shell.overlay', id: 'look-here-onboarding', order: 201 },
        OnboardingSurface,
      ));
    }
  });
})(globalThis);

(function exposeDshDiagnostics(global) {
  const VERSION = "0.5.3";
  const PINNED_DSH = "0.1.0-rc.7";

  function platform() {
    const registry = global.InlineAPlatform;
    if (!registry || !registry.isAvailable || !registry.isAvailable()) {
      return { available: false };
    }
    const current = registry.current();
    return { available: true, kind: current?.kind || null };
  }

  function overlayMounted() {
    return Boolean(global.InlineAIContentHost?.getShadowHost?.());
  }

  function sessionDetected() {
    return Boolean(global.DshSelectionAdapter?.currentSessionId?.());
  }

  function composerAvailable() {
    try {
      const ctx = global.__LOOK_HERE_DSH_CONTEXT__;
      const conversation = ctx?.get?.("conversation");
      const sessions = ctx?.get?.("sessions");
      if (!conversation?.input || !sessions?.binding) return false;
      const sessionId = global.DshSelectionAdapter?.currentSessionId?.();
      const binding = sessionId ? sessions.binding(sessionId) : undefined;
      if (!binding) return false;
      return Boolean(conversation.input.for(binding.ctx));
    } catch (_) {
      return false;
    }
  }

  function quickExplainAvailable() {
    try {
      const ctx = global.__LOOK_HERE_DSH_CONTEXT__;
      return Boolean(ctx?.get?.("connection")?.rpc);
    } catch (_) {
      return false;
    }
  }

  function health() {
    const ok = platform().available;
    return {
      ok,
      version: VERSION,
      dshVersion: PINNED_DSH,
      overlayMounted: overlayMounted(),
      sessionDetected: sessionDetected(),
      composerAvailable: composerAvailable(),
      quickExplainAvailable: quickExplainAvailable()
    };
  }

  function panel() {
    const hostApi = global.InlineAIContentHost;
    const state = hostApi?.getPanelState?.() || null;
    const chip = hostApi?.getQuoteChip?.() || null;
    const answerSurface = hostApi?.getAnswerSurface?.() || null;
    const stack = hostApi?.getInteractionStack?.() || null;
    return {
      active: Boolean(state),
      collapsed: Boolean(state?.collapsed),
      streaming: Boolean(state?.streaming),
      mode: state?.mode || null,
      chipDisabled: chip ? Boolean(chip.disabled) : null,
      answerSurfaceHidden: answerSurface ? answerSurface.classList.contains("hidden") : null,
      stackCollapsedClass: stack ? stack.classList.contains("answer-collapsed") : null,
      panelCount: hostApi?.getShadowHost?.()?.shadowRoot
        ? Array.from(hostApi.getShadowHost().shadowRoot.querySelectorAll(".interaction-stack")).length
        : 0
    };
  }

  function selection() {
    const adapter = global.DshSelectionAdapter;
    return {
      sessionId: adapter?.currentSessionId?.() || null,
      workspaceId: adapter?.currentWorkspaceId?.() || null,
      dom: global.DshDom || null
    };
  }

  function composer() {
    const adapter = global.DshComposerAdapter;
    const seat = adapter ? document.querySelector(global.DshDom?.composerSeatSelector || "[data-composer-seat]") : null;
    return {
      adapterAvailable: Boolean(adapter),
      seatPresent: Boolean(seat)
    };
  }

  async function storage() {
    const adapter = global.DshStorageAdapter;
    if (!adapter) return { available: false };
    const C = global.InlineAIConstants;
    const stored = await adapter.get([C.STORAGE_KEYS.settings, C.STORAGE_KEYS.memories]);
    return {
      available: true,
      shards: adapter.shardsFor(C.STORAGE_KEYS.memories),
      settingsPresent: Boolean(stored[C.STORAGE_KEYS.settings]),
      memoryCount: Object.keys(stored[C.STORAGE_KEYS.memories] || {}).length
    };
  }

  async function quickExplainJobs() {
    try {
      const ctx = global.__LOOK_HERE_DSH_CONTEXT__;
      const rpc = ctx?.get?.("connection")?.rpc;
      if (!rpc) return { available: false };
      const result = await rpc.call("/look-here", "quick/diag", {});
      if (!result.ok) return { available: true, error: result.error };
      return { available: true, ...result.value };
    } catch (error) {
      return { available: false, error: String(error?.message || error) };
    }
  }

  async function selfTest() {
    const results = [];
    const check = async (name, fn) => {
      try {
        await fn();
        results.push({ name, ok: true });
      } catch (error) {
        results.push({ name, ok: false, error: String(error?.message || error) });
      }
    };
    await check("platform registered", () => {
      if (!platform().available) throw new Error("platform missing");
    });
    await check("overlay host hook present", () => {
      if (!global.InlineAIContentHost) throw new Error("InlineAIContentHost missing");
    });
    await check("storage adapter roundtrip", async () => {
      const adapter = global.DshStorageAdapter;
      const C = global.InlineAIConstants;
      if (!adapter || !C) throw new Error("storage adapter missing");
      await adapter.set({ [C.STORAGE_KEYS.settings]: (await adapter.get([C.STORAGE_KEYS.settings]))[C.STORAGE_KEYS.settings] || {} });
    });
    await check("selection adapter present", () => {
      if (!global.DshSelectionAdapter) throw new Error("selection adapter missing");
    });
    await check("composer adapter present", () => {
      if (!global.DshComposerAdapter) throw new Error("composer adapter missing");
    });
    await check("quick explain client present", () => {
      if (!global.QuickExplainClient) throw new Error("quick explain client missing");
    });
    await check("history view present", () => {
      if (!global.InlineAIHistoryView) throw new Error("history view missing");
    });
    return results;
  }

  global.__LOOK_HERE_DSH_DIAGNOSTICS__ = Object.freeze({
    health,
    platform,
    panel,
    selection,
    composer,
    storage,
    quickExplainJobs,
    selfTest
  });
})(globalThis);

var React = require('react');

var overlayStyle = {
  position: 'fixed',
  inset: '0',
  pointerEvents: 'none',
  zIndex: '2147483000'
};

var LookHereOverlayRoot = function LookHereOverlayRoot() {
  var ref = React.useRef(null);
  React.useEffect(function () {
    var node = ref.current;
    if (!node) return;
    var hostApi = globalThis.InlineAIContentHost;
    if (hostApi) {
      hostApi.setMountRoot(node);
    }
  }, []);
  return React.createElement('div', { ref: ref, style: overlayStyle });
};

exports.inject = ['settingsScope'];

exports.apply = function apply(ctx) {
  if (!ctx) return;
  globalThis.__LOOK_HERE_DSH_CONTEXT__ = ctx;
  const slots = ctx.get ? ctx.get('slots') : undefined;
  if (slots === undefined) return;
  const settingsCard = lookHereSettingsCardModule.registerSettingsCard(ctx);
  if (ctx.get && typeof ctx.get('locale')?.register === 'function') {
    ctx.get('locale').register(settingsCard.localeNs, {
      zh: settingsCard.locales.zh,
      en: settingsCard.locales.en
    });
  }
  settingsCard.register(slots);
  const historySurface = globalThis.DshHistorySurface;
  if (historySurface) {
    historySurface.register(slots, ctx);
  }
  slots.inject('shell.overlay', () => slots.register(
    { name: 'shell.overlay', id: 'look-here-overlay-root', order: 100 },
    LookHereOverlayRoot,
  ));
  console.log('[look-here] DSH client module loaded');
};

    return module.exports;
  },
});
