const CHANNEL = "/look-here";

export function installRpc(ctx, service) {
  if (!ctx.connection?.rpc?.handle) {
    console.warn("[look-here] ctx.connection.rpc unavailable; Quick Explain disabled.");
    return null;
  }

  const disposers = [];
  disposers.push(ctx.connection.rpc.handle(CHANNEL, async (endpoint, payload, signal) => {
    try {
      switch (endpoint) {
        case "quick/start":
          return { ok: true, value: await service.start(payload || {}) };
        case "quick/poll":
          return { ok: true, value: service.poll(payload || {}) };
        case "quick/cancel":
          return { ok: true, value: service.cancel(payload || {}) };
        case "quick/diag": {
          const states = { running: 0, done: 0, error: 0, cancelled: 0 };
          for (const job of service.jobs.values()) {
            states[job.status] = (states[job.status] || 0) + 1;
          }
          return { ok: true, value: { jobs: service.jobs.size, states } };
        }
        case "quick/models": {
          const provider = payload?.provider;
          if (provider) {
            const models = await ctx.llm.listModels(provider).catch(() => []);
            return {
              ok: true,
              value: {
                provider,
                models: models.map((item) => ({ id: item.id, name: item.name }))
              }
            };
          }
          const providers = ctx.llm.listProviders().map((item) => ({ id: item.id, name: item.name }));
          return { ok: true, value: { providers } };
        }
        default:
          return { ok: false, error: { code: "internal", message: `unknown endpoint: ${endpoint}`, details: {} } };
      }
    } catch (error) {
      return { ok: false, error: { code: "internal", message: String(error?.message || error), details: {} } };
    }
  }, { authority: "loopback" }));

  return () => Promise.all(disposers.map((dispose) => dispose()));
}
