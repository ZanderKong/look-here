import z from "@deepseek-ai/schemastery";
import { installSettingsSection, settingsNamespace } from "@deepseek-ai/dsh-settings";

export const LOOK_HERE_SETTINGS_NS = settingsNamespace("look-here");

export const LOOK_HERE_SETTINGS_DEFAULT = Object.freeze({
  modelProvider: "",
  model: "",
  language: "auto",
  defaultQuestion: "联系上下文{{term}} ，请用简洁中文解释这个概念。如果在该文中单独定义了该词，则回答。",
  includePageContext: true,
  selectionActionPriority: "explanationFirst",
  defaultSaveScope: "all",
  defaultReminder: "hoverWeak",
  highlightColor: "#c98257",
  hideReminders: false
});

export const LOOK_HERE_SETTINGS_SCHEMA = z.object({
  modelProvider: z.string().default(""),
  model: z.string().default(""),
  language: z.union(["auto", "zh", "en"]).default("auto"),
  defaultQuestion: z.string().default(LOOK_HERE_SETTINGS_DEFAULT.defaultQuestion),
  includePageContext: z.boolean().default(true),
  selectionActionPriority: z.union(["explanationFirst", "annotationFirst"]).default("explanationFirst"),
  defaultSaveScope: z.union(["page", "site", "all"]).default("all"),
  defaultReminder: z.union(["none", "hoverWeak", "alwaysWeak", "hoverStrong", "alwaysStrong"]).default("hoverWeak"),
  highlightColor: z.string().default("#c98257"),
  hideReminders: z.boolean().default(false)
});

export function installSettings(ctx) {
  let source = () => LOOK_HERE_SETTINGS_DEFAULT;
  installSettingsSection(ctx, LOOK_HERE_SETTINGS_NS, LOOK_HERE_SETTINGS_SCHEMA, LOOK_HERE_SETTINGS_DEFAULT, {
    setSource: (current) => {
      source = current;
    },
    onChange: () => {},
    validate: (value) => {
      if (!["auto", "zh", "en"].includes(value.language)) {
        throw new Error(`unsupported language: ${value.language}`);
      }
    }
  });
  return {
    current: () => source(),
    namespace: LOOK_HERE_SETTINGS_NS
  };
}
