const TTL_MS = 10 * 60 * 1000;

function normalizeMessages(messages, selection) {
  const systemParts = [];
  const rest = [];
  for (const message of messages || []) {
    if (!message) continue;
    if (message.role === "system") {
      const text = Array.isArray(message.content)
        ? message.content.filter((block) => block?.type === "text").map((block) => block.text).join("\n")
        : String(message.content ?? "");
      if (text) systemParts.push(text);
      continue;
    }
    const role = message.role === "assistant" ? "assistant" : "user";
    rest.push({
      id: message.id || `look-here-${rest.length}`,
      role,
      content: Array.isArray(message.content)
        ? message.content
        : [{ type: "text", text: String(message.content ?? "") }],
      source: role === "assistant"
        ? { kind: "model", provider: selection.provider, model: selection.model }
        : { kind: "user" }
    });
  }
  const system = systemParts.join("\n");
  return { messages: rest, system: system || undefined };
}

export function createQuickExplainService(ctx, { getModelOverride } = {}) {
  const jobs = new Map();

  function resolveModel(sessionId) {
    if (getModelOverride) {
      try {
        const override = getModelOverride();
        if (override?.provider && override?.model) {
          return { provider: override.provider, model: override.model };
        }
      } catch (_) {
        // Fall through to session resolution.
      }
    }
    if (sessionId && ctx.agents) {
      try {
        const agent = ctx.agents.get(sessionId);
        const header = agent?.session?.requestHeader?.()?.config;
        if (header?.provider && header?.model) {
          return {
            provider: header.provider,
            model: header.model,
            reasoningEffort: header.reasoningEffort
          };
        }
      } catch (_) {
        // Session may not be live; fall through to the deployment default.
      }
    }
    try {
      return ctx.get?.("agentDefaultModel")?.currentSelection?.() || null;
    } catch (_) {
      return null;
    }
  }

  function start({ requestId, sessionId, messages }) {
    if (!requestId) {
      throw new Error("requestId is required");
    }
    const job = {
      requestId,
      sessionId: sessionId || null,
      status: "running",
      chunks: [],
      cursor: 0,
      error: null,
      abort: new AbortController(),
      createdAt: Date.now(),
      lastReadAt: Date.now()
    };
    jobs.set(requestId, job);

    const selection = resolveModel(sessionId);
    if (!selection?.provider || !selection?.model) {
      job.status = "error";
      job.error = {
        code: "model-unavailable",
        message: "no model selected for this session",
        details: {}
      };
      return { requestId };
    }

    runJob(job, selection, messages);
    return { requestId };
  }

  async function runJob(job, selection, messages) {
    try {
      const normalized = normalizeMessages(messages, selection);
      const stream = ctx.llm.stream({
        provider: selection.provider,
        model: selection.model,
        reasoningEffort: selection.reasoningEffort,
        messages: normalized.messages,
        system: normalized.system,
        signal: job.abort.signal
      });
      for await (const chunk of stream) {
        if (chunk.type === "text-delta" && chunk.text) {
          job.chunks.push(chunk.text);
        } else if (chunk.type === "finish") {
          const kind = chunk.reason?.kind;
          if (kind === "error" || kind === "aborted") {
            job.status = "error";
            job.error = {
              code: kind === "aborted" ? "cancelled" : "stream-failed",
              message: chunk.reason?.failure?.message || (kind === "aborted" ? "stream aborted" : "stream failed"),
              details: {}
            };
          }
        }
      }
      if (job.status === "running") {
        job.status = "done";
      }
    } catch (error) {
      if (job.abort.signal.aborted || error?.name === "AbortError") {
        job.status = "cancelled";
      } else {
        job.status = "error";
        job.error = {
          code: "stream-failed",
          message: String(error?.message || error),
          details: {}
        };
      }
    }
  }

  function poll({ requestId, cursor = 0 }) {
    const job = jobs.get(requestId);
    if (!job) {
      return { status: "missing" };
    }
    job.lastReadAt = Date.now();
    cleanup();
    const safeCursor = Number.isFinite(cursor) && cursor >= 0 ? cursor : 0;
    const chunks = job.chunks.slice(safeCursor);
    return {
      status: job.status,
      chunks,
      cursor: safeCursor + chunks.length,
      error: job.error
    };
  }

  function cancel({ requestId }) {
    const job = jobs.get(requestId);
    if (!job) {
      return { ok: true };
    }
    job.abort.abort();
    job.status = "cancelled";
    return { ok: true };
  }

  function cleanup() {
    const now = Date.now();
    for (const [id, job] of jobs) {
      const terminal = job.status === "done" || job.status === "error" || job.status === "cancelled";
      if (terminal && now - job.lastReadAt > TTL_MS) {
        jobs.delete(id);
      }
    }
  }

  function dispose() {
    for (const job of jobs.values()) {
      job.abort.abort();
    }
    jobs.clear();
  }

  return { start, poll, cancel, cleanup, dispose, jobs };
}
