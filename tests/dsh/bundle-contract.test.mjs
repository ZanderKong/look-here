import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const BUNDLE_PATH = "dist/dsh/client.js";
const HOST_PATH = "dist/dsh/index.js";

function bundle() {
  if (!existsSync(BUNDLE_PATH)) {
    throw new Error("dist/dsh/client.js missing — run `npm run build:dsh` first");
  }
  return readFileSync(BUNDLE_PATH, "utf8");
}

test("package.json declares the DSH plugin metadata", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  assert.equal(pkg.dsh.bundle.patch, "./dsh/cordis.patch.yml");
  assert.equal(pkg.dsh.client.platform, "web");
  assert.ok(Array.isArray(pkg.dsh.client.inject));
  assert.equal(pkg.exports["."], "./dist/dsh/index.js");
  assert.equal(pkg.exports["./client"], "./dist/dsh/client.js");
});

test("cordis.patch.yml inserts the plugin entry", () => {
  const patch = readFileSync("dsh/cordis.patch.yml", "utf8");
  assert.match(patch, /insert:/);
  assert.match(patch, /id:\s*look-here-dsh/);
  assert.match(patch, /name:\s*look-here/);
});

test("client bundle registers itself under the package id", () => {
  const source = bundle();
  assert.match(source, /^window\.__ModuleLoader__\.load\(\{/);
  assert.match(source, /id: "look-here"/);
  assert.match(source, /factory: \(require\) =>/);
  assert.match(source, /var module = \{ exports: \{\} \}/);
  assert.match(source, /Object\.defineProperty\(exports, Symbol\.toStringTag/);
  assert.match(source, /exports\.apply/);
  assert.match(source, /return module\.exports/);
});

test("client bundle carries the original product modules in dependency order", () => {
  const source = bundle();
  const order = [
    ["platform registry", "exposeInlineAiPlatform"],
    ["dsh selection adapter", "exposeDshSelectionAdapter"],
    ["dsh platform", "exposeInlineAiDshPlatform"],
    ["constants", "exposeInlineAIConstants"],
    ["annotations", "exposeInlineAIAnnotations"],
    ["annotation runtime", "exposeInlineAIAnnotationRuntime"],
    ["content performance", "exposeInlineAIPerformance"],
    ["panel layout", "exposeInlineAiPanelLayout"],
    ["content ui", "exposeInlineAIContentUi"],
    ["content", "(function inlineAiContent()"],
    ["settings card", "lookHereSettingsCardModule"],
    ["history surface", "exposeDshHistorySurface"],
    ["diagnostics", "__LOOK_HERE_DSH_DIAGNOSTICS__"],
    ["client apply", "exports.apply = function apply(ctx)"]
  ];
  let previous = -1;
  for (const [name, needle] of order) {
    const at = source.indexOf(needle);
    assert.ok(at >= 0, `${name} must be in the bundle`);
    assert.ok(at > previous, `${name} must load in dependency order`);
    previous = at;
  }
});

test("host entry exports the cordis plugin contract", () => {
  const host = readFileSync(HOST_PATH, "utf8");
  assert.match(host, /export const name = "look-here"/);
  assert.match(host, /export const inject = \["connection", "agents", "llm"\]/);
  assert.match(host, /export function apply\(ctx\)/);
  for (const file of ["quick-explain.js", "rpc.js", "settings.js"]) {
    assert.ok(existsSync(`dist/dsh/${file}`), `${file} must ship with the host bundle`);
  }
});

test("host settings namespace matches the client card key", () => {
  const settings = readFileSync("dist/dsh/settings.js", "utf8");
  assert.match(settings, /settingsNamespace\("look-here"\)/);
  const bundleSource = bundle();
  assert.match(bundleSource, /key: 'look-here'/);
});

test("client bundle keeps the platform isolated from the product core", () => {
  const content = readFileSync("src/content/content.js", "utf8");
  assert.doesNotMatch(content, /@deepseek-ai\//);
  assert.doesNotMatch(content, /ctx\.llm|ctx\.connection|inputActions|SessionId/);
  assert.doesNotMatch(content, /data-chat-anchor-key/);

  const shared = readFileSync("src/shared/constants.js", "utf8");
  assert.doesNotMatch(shared, /@deepseek-ai\//);
});
