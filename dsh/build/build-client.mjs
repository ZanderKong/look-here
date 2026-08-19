import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const outDir = join(root, "dist/dsh");
mkdirSync(outDir, { recursive: true });

const ENTRY_ID = "look-here";

const clientSources = [
  "src/platform/platform.js",
  "dsh/client/dsh-dom.js",
  "dsh/client/selection-adapter.js",
  "dsh/client/quick-explain-client.js",
  "dsh/client/composer-adapter.js",
  "dsh/client/storage-adapter.js",
  "src/platform/dsh-platform.js",
  "src/shared/constants.js",
  "src/shared/annotations.js",
  "src/content/annotation-runtime.js",
  "src/content/content-performance.js",
  "src/content/panel-layout.js",
  "src/content/content-ui.js",
  "src/content/content.js",
  "dsh/client/history-view.js",
  "dsh/client/settings-card.js",
  "dsh/client/history-surface.js",
  "dsh/client/diagnostics.js",
  "dsh/client/overlay-root.js",
  "dsh/client/index.js"
];

const present = clientSources.filter((rel) => existsSync(join(root, rel)));
const missing = clientSources.filter((rel) => !present.includes(rel));
if (missing.length) {
  console.warn(`build-client: skipping missing sources: ${missing.join(", ")}`);
}

const parts = present.map((rel) => readFileSync(join(root, rel), "utf8"));
const body = parts.join("\n");

const bundle = [
  "window.__ModuleLoader__.load({",
  `  id: ${JSON.stringify(ENTRY_ID)},`,
  "  factory: (require) => {",
  "    var module = { exports: {} };",
  "    var exports = module.exports;",
  "    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });",
  body,
  "    return module.exports;",
  "  },",
  "});",
  ""
].join("\n");

writeFileSync(join(outDir, "client.js"), bundle);

const hostDir = join(root, "dsh/host");
for (const entry of readdirSync(hostDir)) {
  const sourcePath = join(hostDir, entry);
  if (!statSync(sourcePath).isFile()) continue;
  copyFileSync(sourcePath, join(outDir, entry));
}

console.log(`built ${join(outDir, "client.js")} (${bundle.length} bytes, ${present.length} sources)`);
console.log(`built host files in ${outDir}`);
