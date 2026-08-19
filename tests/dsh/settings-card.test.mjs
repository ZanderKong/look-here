import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const CONSTANTS_SOURCE = readFileSync("src/shared/constants.js", "utf8");
const SOURCE = readFileSync("dsh/client/settings-card.js", "utf8");

function reactStub() {
  return {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (init) => [init, () => {}],
    useEffect: () => {}
  };
}

function loadModule({ withSettingsScope = true } = {}) {
  const setCalls = [];
  const sandbox = {
    exports: {},
    console,
    require: () => reactStub(),
    document: { createElement: () => ({ remove: () => {} }), head: { appendChild: () => {} } },
    __LOOK_HERE_DSH_CONTEXT__: {},
    settingsScope: withSettingsScope
      ? {
          bind({ namespace }) {
            return {
              getSnapshot: () => ({ status: "ready", value: { language: "auto" }, writable: true }),
              subscribe: () => () => {},
              set: (field, value) => { setCalls.push([field, value]); return Promise.resolve(); },
              unset: () => Promise.resolve()
            };
          }
        }
      : null,
    storageWrites: {},
    DshStorageAdapter: {
      set(values) { Object.assign(sandbox.storageWrites, values); return Promise.resolve(); },
      get: () => Promise.resolve({}),
      remove: () => Promise.resolve(),
      onChanged: () => () => {}
    },
    globalThis: null
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CONSTANTS_SOURCE, sandbox, { filename: "constants.js" });
  vm.runInContext(SOURCE, sandbox, { filename: "settings-card.js" });
  return { sandbox, module: sandbox.exports.lookHereSettingsCardModule, setCalls };
}

test("mirrorSettings maps the namespace value onto the product settings shape", () => {
  const { module } = loadModule();
  const mirror = module.lookHereMirrorSettings({
    language: "zh",
    defaultQuestion: "问：{{term}}",
    includePageContext: false,
    selectionActionPriority: "annotationFirst",
    defaultSaveScope: "site",
    defaultReminder: "hoverStrong",
    highlightColor: "#6f8f7b",
    hideReminders: true,
    modelProvider: "deepseek",
    model: "deepseek-chat"
  });
  assert.equal(JSON.stringify(mirror), JSON.stringify({
    language: "zh",
    defaultQuestion: "问：{{term}}",
    includePageContext: false,
    selectionActionPriority: "annotationFirst",
    highlightColor: "#6f8f7b"
  }), "mirror carries only product-core fields; model and removed settings stay in the DSH namespace");
});

test("defaultQuestionFor returns the product language default", () => {
  const { module } = loadModule();
  assert.match(module.lookHereDefaultQuestionFor("zh"), /联系上下文/);
  assert.match(module.lookHereDefaultQuestionFor("en"), /context/i);
});

test("settings card registers into settings.plugin.item under the plugin namespace", () => {
  const { module } = loadModule();
  const registrations = [];
  const injected = [];
  const slots = {
    inject(name, callback) {
      injected.push({ name, callback });
    },
    register(entry, component) {
      registrations.push({ entry, component });
      return { entry, component };
    }
  };
  const card = module.registerSettingsCard({ settingsScope: null, effect: () => {} });
  card.register(slots);
  assert.equal(injected.length, 1);
  assert.equal(injected[0].name, "settings.plugin.item");

  const generator = injected[0].callback();
  assert.equal(typeof generator.next, "function", "keyed slot registration must be a generator");
  generator.next();
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].entry.name, "settings.plugin.item");
  assert.equal(registrations[0].entry.key, "look-here");
  assert.equal(registrations[0].entry.locale, "settings.lookHere");
  assert.equal(typeof registrations[0].entry.inject, "function");
});

test("controller.setField forwards to settingsScope and mirrors into the storage adapter", async () => {
  const { module, setCalls, sandbox } = loadModule();
  const card = module.registerSettingsCard({ settingsScope: sandbox.settingsScope, effect: () => {} });
  const value = {
    language: "zh",
    defaultQuestion: "问：{{term}}",
    includePageContext: true,
    selectionActionPriority: "explanationFirst",
    defaultSaveScope: "all",
    defaultReminder: "hoverWeak",
    highlightColor: "#c98257",
    hideReminders: false
  };
  await card.controller.setField("language", "en");
  assert.deepEqual(setCalls, [["language", "en"]]);
  card.controller.mirror(value);
  assert.ok(sandbox.storageWrites.inlineai_settings, "mirror must write the product settings key");
  assert.equal(sandbox.storageWrites.inlineai_settings.language, "zh");
  assert.equal(sandbox.storageWrites.inlineai_settings.selectionActionPriority, "explanationFirst");
});

test("card works without a settings scope (unavailable snapshot)", () => {
  const { module } = loadModule({ withSettingsScope: false });
  const card = module.registerSettingsCard({ effect: () => {} });
  assert.equal(card.localeNs, "settings.lookHere");
  assert.ok(card.locales.zh.cardTitle);
  assert.ok(card.locales.en.cardTitle);
});

test("card drops history/onboarding entries and exposes the answer model section", () => {
  const card = readFileSync("dsh/client/settings-card.js", "utf8");
  assert.doesNotMatch(card, /historyExplanations|historyAnnotations|onboardingOpen/);
  assert.doesNotMatch(card, /saveScopeLabel|reminderLabel|hideRemindersLabel/);
  assert.match(card, /modelLabel/);
  assert.match(card, /quick\/models/);
  assert.match(card, /modelProvider/);
});
