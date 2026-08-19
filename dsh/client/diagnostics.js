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
