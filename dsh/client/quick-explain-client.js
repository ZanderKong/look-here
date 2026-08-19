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
