import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const CONSTANTS_SOURCE = readFileSync("src/shared/constants.js", "utf8");
const ANNOTATIONS_SOURCE = readFileSync("src/shared/annotations.js", "utf8");
const SOURCE = readFileSync("dsh/client/history-view.js", "utf8");

function loadView() {
  const sandbox = {
    console,
    chrome: { i18n: { getUILanguage: () => "zh-CN" } },
    navigator: { language: "zh-CN" }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(CONSTANTS_SOURCE, sandbox, { filename: "constants.js" });
  vm.runInContext(ANNOTATIONS_SOURCE, sandbox, { filename: "annotations.js" });
  vm.runInContext(SOURCE, sandbox, { filename: "history-view.js" });
  return sandbox.InlineAIHistoryView;
}

function memory(id, term, scope, pageUrl, siteHost, cards = []) {
  return {
    id, term, termKey: term.toLowerCase(), scope, pageUrl, siteHost,
    saved: true, savedAt: 1, updatedAt: 2, cards
  };
}

test("buildGroups groups saved memories by term key and sorts by recency", () => {
  const view = loadView();
  const memories = {
    a: memory("a", "React", "all", "https://x.com/", "x.com", [{ response: "r1", savedAt: 5, createdAt: 5 }]),
    b: memory("b", "React", "page", "https://y.com/", "y.com", [{ response: "r2", savedAt: 9, createdAt: 9 }]),
    c: memory("c", "Vue", "all", "https://x.com/", "x.com", [{ response: "v1", savedAt: 3, createdAt: 3 }]),
    d: { id: "d", term: "Unsaved", termKey: "unsaved", saved: false, cards: [] }
  };
  const groups = view.buildGroups(memories);
  assert.equal(groups.length, 2);
  const react = groups.find((group) => group.key === "react");
  assert.equal(react.memories.length, 2);
  assert.equal(react.cards.length, 2);
  assert.equal(react.cards[0].response, "r2", "newest card first");
});

test("filterGroups applies query and scope filters", () => {
  const view = loadView();
  const groups = view.buildGroups({
    a: memory("a", "React", "all", "https://x.com/", "x.com", [{ response: "hooks are fun", savedAt: 1, createdAt: 1 }]),
    b: memory("b", "Vue", "page", "https://page.example/", "example.com", [{ response: "composition api", savedAt: 2, createdAt: 2 }])
  });
  assert.equal(view.filterGroups(groups, { query: "hooks" }).length, 1);
  assert.equal(view.filterGroups(groups, { query: "" }).length, 2);
  assert.equal(view.filterGroups(groups, { query: "", scope: "global" }).length, 1, "only scope=all memories survive the global filter");
  assert.equal(view.filterGroups(groups, { query: "", scope: "currentPage", activePageUrl: "https://page.example/" }).length, 1);
  assert.equal(view.filterGroups(groups, { query: "", scope: "currentSite", activeHost: "example.com" }).length, 1);
  assert.equal(view.filterGroups(groups, { query: "", scope: "currentPage", activePageUrl: "https://other.example/" }).length, 0);
});

test("renderGroup escapes text and renders expandable cards with markdown", () => {
  const view = loadView();
  const groups = view.buildGroups({
    a: memory("a", "React", "all", "https://x.com/", "x.com", [{ response: "use **hooks**\nnext line", savedAt: 1, createdAt: 1, kind: "full" }])
  });
  const html = view.renderGroup(groups[0], { expanded: true, language: "zh" });
  assert.match(html, /data-action="toggle-expand"/);
  assert.match(html, /data-action="copy-group"/);
  assert.match(html, /data-action="delete-group"/);
  assert.match(html, /<strong>hooks<\/strong>/);
  assert.match(html, /<br>/);
});

test("renderStoredMarkdown escapes html before applying inline rules", () => {
  const view = loadView();
  const html = view.renderStoredMarkdown("<script>alert(1)</script> and **bold**");
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<strong>bold<\/strong>/);
});

test("renderAnnotationBatch renders quote/note pairs with status badge", () => {
  const view = loadView();
  const batch = {
    id: "batch-1",
    pageKey: "https://x.com/",
    pageUrl: "https://x.com/",
    pageTitle: "X page",
    siteHost: "x.com",
    status: "collecting",
    items: [{ id: "i1", quote: "原文引用", note: "我的批注", order: 0, createdAt: 1, updatedAt: 1 }],
    createdAt: 1,
    updatedAt: 2
  };
  const html = view.renderAnnotationBatch(batch, { expanded: true, language: "zh" });
  assert.match(html, /data-action="toggle-annotation"/);
  assert.match(html, /data-action="copy-annotation"/);
  assert.match(html, /data-action="delete-annotation-batch"/);
  assert.match(html, /原文引用/);
  assert.match(html, /我的批注/);
});

test("groupToText flattens cards and followups", () => {
  const view = loadView();
  const groups = view.buildGroups({
    a: memory("a", "React", "all", "https://x.com/", "x.com", [{
      response: "answer", savedAt: 1, createdAt: 1, kind: "full",
      followups: [{ query: "why?", response: "because" }]
    }])
  });
  const text = view.groupToText(groups[0], "zh");
  assert.match(text, /React/);
  assert.match(text, /answer/);
  assert.match(text, /why\?/);
  assert.match(text, /because/);
});
