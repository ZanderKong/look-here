import test from "node:test";
import assert from "node:assert/strict";
import { createQuickExplainService } from "../../dsh/host/quick-explain.js";

function fakeLlm(chunks, { throws } = {}) {
  return {
    stream: async function* stream() {
      if (throws) {
        throw new Error("provider exploded");
      }
      for (const text of chunks) {
        yield { type: "text-delta", index: 0, text };
      }
      yield { type: "finish", reason: { kind: "stop" } };
    }
  };
}

function makeCtx({ llm, header, defaultSelection, agents = true } = {}) {
  const ctx = {};
  if (llm) ctx.llm = llm;
  if (agents) {
    ctx.agents = {
      get(sessionId) {
        if (!header) return undefined;
        return { session: { requestHeader: () => ({ config: header }) } };
      }
    };
  }
  ctx.get = (key) => {
    if (key === "agentDefaultModel" && defaultSelection !== undefined) {
      return { currentSelection: () => defaultSelection };
    }
    return undefined;
  };
  return ctx;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("quick explain streams chunks to done", async () => {
  const ctx = makeCtx({
    llm: fakeLlm(["Hello", " world"]),
    header: { provider: "deepseek", model: "deepseek-chat" }
  });
  const service = createQuickExplainService(ctx);
  service.start({ requestId: "req-1", sessionId: "sess-1", messages: [{ role: "user", content: "hi" }] });

  await wait(30);
  const first = service.poll({ requestId: "req-1", cursor: 0 });
  assert.equal(first.status, "done");
  assert.deepEqual(first.chunks, ["Hello", " world"]);
  assert.equal(first.cursor, 2);

  const second = service.poll({ requestId: "req-1", cursor: first.cursor });
  assert.deepEqual(second.chunks, []);
  assert.equal(second.status, "done");
});

test("follow-up mini-threads carry valid message sources and a system slot", async () => {
  let seen = null;
  const ctx = makeCtx({ header: { provider: "deepseek", model: "deepseek-chat" } });
  ctx.llm = {
    stream: async function* stream(options) {
      seen = options;
      yield { type: "finish", reason: { kind: "stop" } };
    }
  };
  const service = createQuickExplainService(ctx);
  service.start({
    requestId: "req-followup",
    sessionId: "sess-1",
    messages: [
      { role: "system", content: "system instruction" },
      { role: "user", content: "first question" },
      { role: "assistant", content: "first answer" },
      { role: "user", content: "follow-up question" }
    ]
  });
  await wait(30);
  assert.equal(seen.system, "system instruction");
  assert.equal(seen.messages.length, 3);
  assert.deepEqual(seen.messages.map((message) => message.role), ["user", "assistant", "user"]);
  assert.deepEqual(seen.messages[0].source, { kind: "user" });
  assert.deepEqual(seen.messages[1].source, { kind: "model", provider: "deepseek", model: "deepseek-chat" });
  assert.deepEqual(seen.messages[2].source, { kind: "user" });
  assert.equal(seen.messages[1].content[0].type, "text");
  assert.equal(seen.messages[1].content[0].text, "first answer");
});

test("quick explain reports model-unavailable without a model", async () => {
  const ctx = makeCtx({ llm: fakeLlm([]), agents: false, defaultSelection: undefined });
  const service = createQuickExplainService(ctx);
  service.start({ requestId: "req-2", sessionId: "sess-1", messages: [] });
  const result = service.poll({ requestId: "req-2" });
  assert.equal(result.status, "error");
  assert.equal(result.error.code, "model-unavailable");
});

test("quick explain falls back to the deployment default model", async () => {
  const ctx = makeCtx({
    llm: fakeLlm(["ok"]),
    defaultSelection: { provider: "deepseek", model: "default-model" }
  });
  const service = createQuickExplainService(ctx);
  service.start({ requestId: "req-3", sessionId: "sess-missing", messages: [] });
  await wait(30);
  assert.equal(service.poll({ requestId: "req-3" }).status, "done");
});

test("quick explain prefers the session request header over the default", async () => {
  let seen = null;
  const ctx = makeCtx({
    header: { provider: "deepseek", model: "session-model" },
    defaultSelection: { provider: "deepseek", model: "default-model" }
  });
  ctx.llm = {
    stream: async function* stream(options) {
      seen = { provider: options.provider, model: options.model };
      yield { type: "finish", reason: { kind: "stop" } };
    }
  };
  const service = createQuickExplainService(ctx);
  service.start({ requestId: "req-4", sessionId: "sess-1", messages: [] });
  await wait(30);
  assert.deepEqual(seen, { provider: "deepseek", model: "session-model" });
});

test("a configured model override wins over the session and default", async () => {
  let seen = null;
  const ctx = makeCtx({
    header: { provider: "deepseek", model: "session-model" },
    defaultSelection: { provider: "deepseek", model: "default-model" }
  });
  ctx.llm = {
    stream: async function* stream(options) {
      seen = { provider: options.provider, model: options.model };
      yield { type: "finish", reason: { kind: "stop" } };
    }
  };
  const service = createQuickExplainService(ctx, {
    getModelOverride: () => ({ provider: "openai", model: "gpt-4.1-mini" })
  });
  service.start({ requestId: "req-override", sessionId: "sess-1", messages: [] });
  await wait(30);
  assert.deepEqual(seen, { provider: "openai", model: "gpt-4.1-mini" });
});

test("an incomplete override falls back to session resolution", async () => {
  let seen = null;
  const ctx = makeCtx({
    header: { provider: "deepseek", model: "session-model" },
    defaultSelection: { provider: "deepseek", model: "default-model" }
  });
  ctx.llm = {
    stream: async function* stream(options) {
      seen = { provider: options.provider, model: options.model };
      yield { type: "finish", reason: { kind: "stop" } };
    }
  };
  const service = createQuickExplainService(ctx, {
    getModelOverride: () => ({ provider: "deepseek", model: "" })
  });
  service.start({ requestId: "req-partial", sessionId: "sess-1", messages: [] });
  await wait(30);
  assert.deepEqual(seen, { provider: "deepseek", model: "session-model" });
});

test("quick explain surfaces stream errors", async () => {
  const ctx = makeCtx({
    llm: fakeLlm([], { throws: true }),
    header: { provider: "deepseek", model: "deepseek-chat" }
  });
  const service = createQuickExplainService(ctx);
  service.start({ requestId: "req-5", sessionId: "sess-1", messages: [] });
  await wait(30);
  const result = service.poll({ requestId: "req-5" });
  assert.equal(result.status, "error");
  assert.equal(result.error.code, "stream-failed");
  assert.match(result.error.message, /provider exploded/);
});

test("quick explain cancel aborts the job", async () => {
  const ctx = makeCtx({ header: { provider: "deepseek", model: "deepseek-chat" } });
  ctx.llm = {
    stream: async function* stream() {
      yield { type: "text-delta", index: 0, text: "partial" };
      await new Promise((resolve) => setTimeout(resolve, 1000));
      yield { type: "finish", reason: { kind: "stop" } };
    }
  };
  const service = createQuickExplainService(ctx);
  service.start({ requestId: "req-6", sessionId: "sess-1", messages: [] });
  await wait(20);
  service.cancel({ requestId: "req-6" });
  assert.equal(service.poll({ requestId: "req-6" }).status, "cancelled");
  assert.equal(service.jobs.get("req-6").abort.signal.aborted, true);
});

test("poll of an unknown request reports missing", () => {
  const service = createQuickExplainService(makeCtx({ agents: false }));
  assert.equal(service.poll({ requestId: "nope" }).status, "missing");
});

test("terminal jobs are cleaned up after their TTL", async () => {
  const ctx = makeCtx({
    llm: fakeLlm(["done"]),
    header: { provider: "deepseek", model: "deepseek-chat" }
  });
  const service = createQuickExplainService(ctx);
  service.start({ requestId: "req-7", sessionId: "sess-1", messages: [] });
  await wait(30);
  assert.equal(service.poll({ requestId: "req-7" }).status, "done");

  const job = service.jobs.get("req-7");
  assert.ok(job, "job should still exist within TTL");
  job.lastReadAt = Date.now() - 11 * 60 * 1000;

  service.cleanup();
  assert.equal(service.jobs.has("req-7"), false);
  assert.equal(service.poll({ requestId: "req-7" }).status, "missing");
});

test("dispose aborts all live jobs", async () => {
  const signals = [];
  const ctx = makeCtx({ header: { provider: "deepseek", model: "deepseek-chat" } });
  ctx.llm = {
    stream: async function* stream(options) {
      signals.push(options.signal);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      yield { type: "finish", reason: { kind: "stop" } };
    }
  };
  const service = createQuickExplainService(ctx);
  service.start({ requestId: "req-8", sessionId: "sess-1", messages: [] });
  await wait(20);
  service.dispose();
  assert.equal(signals[0].aborted, true);
  assert.equal(service.jobs.size, 0);
});
