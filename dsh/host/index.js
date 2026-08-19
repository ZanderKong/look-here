import { createQuickExplainService } from "./quick-explain.js";
import { installRpc } from "./rpc.js";
import { installSettings } from "./settings.js";

export const name = "look-here";

export const inject = ["connection", "agents", "llm"];

export function apply(ctx) {
  const settingsApi = installSettings(ctx);
  const service = createQuickExplainService(ctx, {
    getModelOverride() {
      const settings = settingsApi.current();
      if (settings?.modelProvider && settings?.model) {
        return { provider: settings.modelProvider, model: settings.model };
      }
      return null;
    }
  });
  const disposeRpc = installRpc(ctx, service);
  ctx.effect(() => {
    return () => {
      service.dispose();
      if (disposeRpc) {
        disposeRpc();
      }
    };
  }, "look-here: host");
}
