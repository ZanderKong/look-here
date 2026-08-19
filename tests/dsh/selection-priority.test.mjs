import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync("src/shared/constants.js", "utf8");

function loadConstants() {
  const sandbox = {
    console,
    chrome: { i18n: { getUILanguage: () => "zh-CN" } },
    navigator: { language: "zh-CN" }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: "constants.js" });
  return sandbox.InlineAIConstants;
}

test("question-first maps to short=explain, long=compose", () => {
  const C = loadConstants();
  const settings = { selectionActionPriority: "explanationFirst" };
  assert.equal(C.selectionActionForGesture(settings, "short"), "explain");
  assert.equal(C.selectionActionForGesture(settings, "long"), "compose");
});

test("annotation-first maps to short=compose, long=explain", () => {
  const C = loadConstants();
  const settings = { selectionActionPriority: "annotationFirst" };
  assert.equal(C.selectionActionForGesture(settings, "short"), "compose");
  assert.equal(C.selectionActionForGesture(settings, "long"), "explain");
});

test("unknown priority falls back to question-first", () => {
  const C = loadConstants();
  assert.equal(C.selectionActionForGesture({ selectionActionPriority: "nonsense" }, "short"), "explain");
  assert.equal(C.selectionActionForGesture({}, "long"), "compose");
});

test("the DSH settings card labels the two priorities with user-facing semantics", () => {
  const card = readFileSync("dsh/client/settings-card.js", "utf8");
  assert.match(card, /提问优先（短按直接解释 · 长按自定义提问）/);
  assert.match(card, /批注优先（短按自定义提问或批注 · 长按快速解释）/);
  assert.match(card, /Question first \(short press explains · long press custom ask\)/);
  assert.match(card, /Annotation first \(short press custom ask or annotate · long press explains\)/);
});
