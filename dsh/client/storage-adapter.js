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
