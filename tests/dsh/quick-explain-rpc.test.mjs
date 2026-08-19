import test from "node:test";
import assert from "node:assert/strict";
import { installRpc } from "../../dsh/host/rpc.js";

function captureRpc() {
  const registrations = [];
  return {
    registrations,
    ctx: {
      connection: {
        rpc: {
          handle(channel, handler, options) {
            registrations.push({ channel, handler, options });
            return async () => {};
          }
        }
      }
    }
  };
}

test("rpc installs the /look-here channel with loopback authority", () => {
  const service = { start: async () => ({}), poll: () => ({}), cancel: () => ({}) };
  const { ctx, registrations } = captureRpc();
  installRpc(ctx, service);
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].channel, "/look-here");
  assert.deepEqual(registrations[0].options, { authority: "loopback" });
});

test("rpc routes quick/start poll and cancel endpoints", async () => {
  const calls = [];
  const service = {
    start: async (payload) => { calls.push(["start", payload]); return { requestId: payload.requestId }; },
    poll: (payload) => { calls.push(["poll", payload]); return { status: "done", chunks: [], cursor: 0 }; },
    cancel: (payload) => { calls.push(["cancel", payload]); return { ok: true }; }
  };
  const { ctx, registrations } = captureRpc();
  installRpc(ctx, service);
  const handler = registrations[0].handler;

  const started = await handler("quick/start", { requestId: "r1", sessionId: "s1", messages: [] }, new AbortController().signal);
  assert.deepEqual(started, { ok: true, value: { requestId: "r1" } });

  const polled = await handler("quick/poll", { requestId: "r1", cursor: 0 }, new AbortController().signal);
  assert.deepEqual(polled, { ok: true, value: { status: "done", chunks: [], cursor: 0 } });

  const cancelled = await handler("quick/cancel", { requestId: "r1" }, new AbortController().signal);
  assert.deepEqual(cancelled, { ok: true, value: { ok: true } });

  assert.deepEqual(calls.map((entry) => entry[0]), ["start", "poll", "cancel"]);
});

test("rpc rejects unknown endpoints with an RpcResult error", async () => {
  const service = { start: async () => ({}), poll: () => ({}), cancel: () => ({}) };
  const { ctx, registrations } = captureRpc();
  installRpc(ctx, service);
  const result = await registrations[0].handler("quick/nope", {}, new AbortController().signal);
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "internal");
  assert.match(result.error.message, /unknown endpoint/);
});

test("rpc folds handler exceptions into an RpcResult error", async () => {
  const service = {
    start: async () => { throw new Error("boom"); },
    poll: () => ({}),
    cancel: () => ({})
  };
  const { ctx, registrations } = captureRpc();
  installRpc(ctx, service);
  const result = await registrations[0].handler("quick/start", {}, new AbortController().signal);
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "internal");
  assert.match(result.error.message, /boom/);
});

test("installRpc tolerates a missing connection service", () => {
  const result = installRpc({}, {});
  assert.equal(result, null);
});

test("rpc serves the model catalog for the settings card", async () => {
  const { ctx, registrations } = captureRpc();
  ctx.llm = {
    listProviders: () => [
      { id: "deepseek", name: "DeepSeek" },
      { id: "openai", name: "OpenAI" }
    ],
    listModels: async (provider) => (
      provider === "deepseek"
        ? [{ id: "deepseek-chat", name: "DeepSeek Chat" }]
        : [{ id: "gpt-4.1-mini", name: "GPT-4.1 mini" }]
    )
  };
  installRpc(ctx, { start: async () => ({}), poll: () => ({}), cancel: () => ({}) });
  const handler = registrations[0].handler;

  const providers = await handler("quick/models", {}, new AbortController().signal);
  assert.equal(providers.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(providers.value)), {
    providers: [
      { id: "deepseek", name: "DeepSeek" },
      { id: "openai", name: "OpenAI" }
    ]
  });

  const models = await handler("quick/models", { provider: "openai" }, new AbortController().signal);
  assert.equal(models.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(models.value)), {
    provider: "openai",
    models: [{ id: "gpt-4.1-mini", name: "GPT-4.1 mini" }]
  });
});
