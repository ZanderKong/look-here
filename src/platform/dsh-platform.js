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
