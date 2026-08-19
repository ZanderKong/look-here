import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const BUNDLE_PATH = "dist/dsh/client.js";

const ORIGINAL_SOURCES = [
  "src/content/content.js",
  "src/content/content-ui.js",
  "src/content/panel-layout.js",
  "src/content/annotation-runtime.js",
  "src/content/content-performance.js",
  "src/shared/annotations.js",
  "src/shared/constants.js"
];

function bundle() {
  if (!existsSync(BUNDLE_PATH)) {
    throw new Error("dist/dsh/client.js missing — run `npm run build:dsh` first");
  }
  return readFileSync(BUNDLE_PATH, "utf8");
}

test("DSH bundle reuses the original product modules verbatim", () => {
  const source = bundle();
  for (const path of ORIGINAL_SOURCES) {
    const original = readFileSync(path, "utf8");
    assert.ok(
      source.includes(original),
      `${path} must be embedded verbatim in the DSH bundle (no parallel implementation)`
    );
  }
});

test("DSH bundle keeps the locked UI contracts of the product core", () => {
  const source = bundle();
  const contracts = [
    /grid-template-columns: minmax\(0, 1fr\) 44px 44px/,
    /\.round-action \{[^}]*width: 44px;[^}]*height: 44px;[^}]*border-radius: 999px/s,
    /--card-radius: 26px/,
    /\.input-shell \{[^}]*min-height: 44px;[^}]*border-radius: 999px/s,
    /\.quote-chip/,
    /id="morph-ghost"/,
    /annotation-drawer/,
    /@media \(prefers-reduced-motion: reduce\)/,
    /const interactionPanels = new Map\(\)/,
    /LONG_PRESS_MS = 430/
  ];
  for (const pattern of contracts) {
    assert.match(source, pattern, `contract ${pattern} must survive in the DSH bundle`);
  }
});

test("DSH bundle forbids a parallel answer-card UI", () => {
  const source = bundle();
  assert.doesNotMatch(source, /\.dsh-answer-card/);
  assert.doesNotMatch(source, /dsh-answer-card/);
  assert.doesNotMatch(source, /dsh-quick-panel/);
});

test("independent panel streaming contract stays intact in the DSH bundle", () => {
  const source = bundle();
  assert.match(source, /function streamApi\(instance, \{ messages, onChunk \}\)/);
  assert.match(source, /instance\.stream = stream/);
  assert.doesNotMatch(source, /if \(activePort\) \{\s*activePort\.disconnect\(\)/);
});
