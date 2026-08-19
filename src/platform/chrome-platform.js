(function exposeInlineAiChromePlatform(global) {
  const platformRegistry = global.InlineAPlatform;
  if (!platformRegistry) {
    console.warn("[喏这里] InlineAPlatform registry missing; Chrome platform adapter skipped.");
    return;
  }

  function constantsRef() {
    return global.InlineAIConstants;
  }

  const streamHandles = new Map();

  function storageGet(keys) {
    return chrome.storage.local.get(keys);
  }

  function storageSet(values) {
    return chrome.storage.local.set(values);
  }

  function storageRemove(keys) {
    return chrome.storage.local.remove(keys);
  }

  function storageOnChanged(listener) {
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }

  function aiStream({ requestId, messages, onChunk, onDone, onError, onDisconnect }) {
    const C = constantsRef();
    if (!C) {
      throw new Error("[喏这里] InlineAIConstants missing.");
    }
    const port = chrome.runtime.connect({ name: C.PORTS.stream });
    let finished = false;
    const handle = {
      cancel() {
        if (finished) {
          return;
        }
        finished = true;
        streamHandles.delete(requestId);
        try {
          port.disconnect();
        } catch (_) {
          // The port may already be closed.
        }
      }
    };
    streamHandles.set(requestId, handle);
    port.onMessage.addListener((message) => {
      if (message?.requestId !== requestId) {
        return;
      }
      if (message.type === C.MESSAGE_TYPES.apiChunk) {
        onChunk?.(message.chunk || "");
      } else if (message.type === C.MESSAGE_TYPES.apiDone) {
        handle.cancel();
        onDone?.();
      } else if (message.type === C.MESSAGE_TYPES.apiError) {
        handle.cancel();
        onError?.(message.error || "");
      }
    });
    port.onDisconnect.addListener(() => {
      if (finished) {
        return;
      }
      finished = true;
      streamHandles.delete(requestId);
      onDisconnect?.();
    });
    port.postMessage({
      type: C.MESSAGE_TYPES.apiCall,
      requestId,
      payload: { messages }
    });
    return handle;
  }

  function aiCancel(requestId) {
    const handle = streamHandles.get(requestId);
    if (handle) {
      handle.cancel();
    }
  }

  function currentDocument() {
    return {
      url: `${location.origin}${location.pathname}${location.search}`,
      title: document.title,
      host: location.hostname
    };
  }

  function currentScope() {
    const doc = currentDocument();
    const A = global.InlineAIAnnotations;
    return {
      pageKey: A ? A.pageKeyFor(location) : "",
      pageUrl: doc.url,
      pageTitle: doc.title,
      siteHost: doc.host,
      pageIdentity: location.href
    };
  }

  function openSettings() {
    return chrome.runtime.openOptionsPage();
  }

  function openHistory() {
    return chrome.tabs.create({ url: chrome.runtime.getURL("src/history/history.html") });
  }

  function openOnboarding() {
    const C = constantsRef();
    if (!C) {
      return Promise.reject(new Error("[喏这里] InlineAIConstants missing."));
    }
    return chrome.runtime.sendMessage({ type: C.MESSAGE_TYPES.openOnboarding });
  }

  function messagingSend(message) {
    return chrome.runtime.sendMessage(message);
  }

  function messagingOnMessage(listener) {
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }

  platformRegistry.register(Object.freeze({
    kind: "chrome",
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
      currentDocument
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
