import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync("dsh/client/selection-adapter.js", "utf8");

const NODE_TEXT = 3;
const NODE_ELEMENT = 1;

function createShim() {
  const registry = new Map();

  function textContentOf(node) {
    if (node.nodeType === NODE_TEXT) return node.nodeValue;
    return (node.children || []).map(textContentOf).join("");
  }

  function makeText(value) {
    return {
      nodeType: NODE_TEXT,
      nodeValue: value,
      parentElement: null,
      toString() { return value; }
    };
  }

  function makeElement(tagName, attrs = {}) {
    const element = {
      nodeType: NODE_ELEMENT,
      tagName: String(tagName).toUpperCase(),
      attrs,
      children: [],
      parentElement: null,
      getAttribute(name) {
        return name in this.attrs ? String(this.attrs[name]) : null;
      },
      get textContent() {
        return textContentOf(this);
      },
      append(...nodes) {
        for (const node of nodes) {
          node.parentElement = this;
          this.children.push(node);
        }
        return this;
      },
      matches(selector) {
        const parts = selector.split(",").map((part) => part.trim());
        return parts.some((part) => {
          const plain = part.replace(/\[[^\]]+\]/g, "").trim();
          if (plain && this.tagName !== plain.toUpperCase()) return false;
          const attributePattern = /\[([^\]=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?\]/g;
          for (const match of part.matchAll(attributePattern)) {
            const name = match[1];
            const value = match[2] !== undefined ? match[2] : match[3];
            if (value === undefined && this.getAttribute(name) === null) return false;
            if (value !== undefined && this.getAttribute(name) !== value) return false;
          }
          return true;
        });
      },
      closest(selector) {
        let current = this;
        while (current) {
          if (current.nodeType === NODE_ELEMENT && current.matches(selector)) return current;
          current = current.parentElement;
        }
        return null;
      }
    };
    return element;
  }

  function walkTextNodes(root, accept) {
    const found = [];
    const visit = (node) => {
      if (node.nodeType === NODE_TEXT) {
        if (accept(node)) found.push(node);
        return;
      }
      for (const child of node.children || []) visit(child);
    };
    visit(root);
    return found;
  }

  const shim = {
    registry,
    makeText,
    makeElement,
    document: {
      createElement() { throw new Error("not needed"); },
      createRange() {
        const range = {
          startContainer: null,
          startOffset: 0,
          endContainer: null,
          endOffset: 0,
          selectNodeContents(root) {
            this.startContainer = root;
            this.startOffset = 0;
            this.endContainer = root;
            this.endOffset = -1;
          },
          setStart(node, offset) {
            this.startContainer = node;
            this.startOffset = offset;
          },
          setEnd(node, offset) {
            this.endContainer = node;
            this.endOffset = offset;
          },
          toString() {
            const root = this.startContainer.nodeType === NODE_TEXT
              ? this.startContainer.parentElement
              : this.startContainer;
            if (!root) return "";
            const nodes = walkTextNodes(root, () => true);
            let out = "";
            let started = this.startContainer.nodeType === NODE_ELEMENT;
            for (const node of nodes) {
              if (!started) {
                if (node === this.startContainer) started = true;
                else continue;
              }
              let segment = node.nodeValue;
              if (node === this.startContainer) segment = segment.slice(this.startOffset);
              if (node === this.endContainer && this.endContainer.nodeType === NODE_TEXT) {
                const endOffset = node === this.startContainer ? this.endOffset - this.startOffset : this.endOffset;
                out += segment.slice(0, Math.max(0, endOffset));
                return out;
              }
              out += segment;
            }
            return out;
          }
        };
        return range;
      },
      createTreeWalker(root, showText, { acceptNode }) {
        const nodes = walkTextNodes(root, (node) => acceptNode(node) !== 2);
        let index = -1;
        return {
          nextNode() {
            index += 1;
            if (index >= nodes.length) return null;
            this.currentNode = nodes[index];
            return nodes[index];
          },
          currentNode: null
        };
      },
      querySelector(selector) {
        const match = selector.match(/\[data-chat-anchor-key="([^"]*)"\]/);
        if (!match) return null;
        return registry.get(match[1]) || null;
      }
    },
    Node: { ELEMENT_NODE: NODE_ELEMENT, TEXT_NODE: NODE_TEXT },
    NodeFilter: { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    CSS: {
      escape(value) { return value; }
    },
    window: {
      getSelection() { return shim.currentSelection || null; }
    },
    currentSelection: null
  };
  return shim;
}

function loadAdapter(shim, dshCtx) {
  const sandbox = {
    document: shim.document,
    Node: shim.Node,
    NodeFilter: shim.NodeFilter,
    CSS: shim.CSS,
    window: shim.window,
    __LOOK_HERE_DSH_CONTEXT__: dshCtx || null,
    console,
    globalThis: null
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox);
  return sandbox.DshSelectionAdapter;
}

function selectionStateFor(shim, range) {
  return {
    term: range.toString(),
    range: {
      toString: () => range.toString(),
      commonAncestorContainer: range.startContainer
    }
  };
}

test("resolveSelection builds DshSelectionContext with offsets from anchor row", () => {
  const shim = createShim();
  const adapter = loadAdapter(shim, {
    get(key) {
      if (key === "sessions") return { list: { getSnapshot: () => ({ current: "sess-1" }) } };
      if (key === "workspaces") return { list: { getSnapshot: () => ({ recentWorkspaceId: "ws-1" }) } };
      return undefined;
    }
  });

  const row = shim.makeElement("div", { "data-chat-anchor-key": "anchor-1" });
  shim.registry.set("anchor-1", row);
  const text = shim.makeText("Hello streaming world and more text");
  const paragraph = shim.makeElement("p");
  paragraph.append(text);
  row.append(paragraph);

  const start = 6;
  const end = 15;
  const range = {
    startContainer: text,
    startOffset: start,
    endContainer: text,
    endOffset: end,
    commonAncestorContainer: paragraph,
    toString() { return text.nodeValue.slice(start, end); }
  };
  shim.currentSelection = { rangeCount: 1, isCollapsed: false, getRangeAt: () => range };

  const result = adapter.resolveSelection(selectionStateFor(shim, range));
  assert.ok(result.dsh, "expected dsh metadata");
  assert.equal(result.dsh.sessionId, "sess-1");
  assert.equal(result.dsh.workspaceId, "ws-1");
  assert.equal(result.dsh.anchorKey, "anchor-1");
  assert.equal(result.dsh.selectedText, "streaming");
  assert.equal(result.dsh.startOffset, start);
  assert.equal(result.dsh.endOffset, end);
  assert.equal(result.dsh.prefix, "Hello ");
  assert.ok(result.dsh.suffix.startsWith(" world"));
});

test("resolveSelection ignores selections outside conversation rows", () => {
  const shim = createShim();
  const adapter = loadAdapter(shim);

  const page = shim.makeElement("div");
  const text = shim.makeText("random page text");
  const paragraph = shim.makeElement("p");
  paragraph.append(text);
  page.append(paragraph);

  const range = {
    startContainer: text,
    startOffset: 0,
    endContainer: text,
    endOffset: 5,
    commonAncestorContainer: paragraph,
    toString() { return "random"; }
  };
  shim.currentSelection = { rangeCount: 1, isCollapsed: false, getRangeAt: () => range };
  assert.equal(adapter.resolveSelection(selectionStateFor(shim, range)), null);
});

test("resolveSelection ignores editable targets", () => {
  const shim = createShim();
  const adapter = loadAdapter(shim);

  const row = shim.makeElement("div", { "data-chat-anchor-key": "anchor-2" });
  shim.registry.set("anchor-2", row);
  const textarea = shim.makeElement("textarea");
  const text = shim.makeText("draft");
  textarea.append(text);
  row.append(textarea);

  const range = {
    startContainer: text,
    startOffset: 0,
    endContainer: text,
    endOffset: 5,
    commonAncestorContainer: textarea,
    toString() { return "draft"; }
  };
  shim.currentSelection = { rangeCount: 1, isCollapsed: false, getRangeAt: () => range };
  assert.equal(adapter.resolveSelection(selectionStateFor(shim, range)), null);
});

test("resolveAnchor re-anchors by offsets after DOM rerender", () => {
  const shim = createShim();
  const adapter = loadAdapter(shim);

  const oldRow = shim.makeElement("div", { "data-chat-anchor-key": "anchor-3" });
  shim.registry.set("anchor-3", oldRow);
  const oldText = shim.makeText("first version of the message");
  oldRow.append(shim.makeElement("p").append(oldText));

  const staleRange = {
    startContainer: oldText,
    startOffset: 6,
    endContainer: oldText,
    endOffset: 13,
    commonAncestorContainer: oldRow,
    toString() { return "version"; }
  };

  const state = selectionStateFor(shim, staleRange);
  state.dsh = {
    sessionId: "sess-1",
    workspaceId: "ws-1",
    anchorKey: "anchor-3",
    selectedText: "version",
    containerText: "first version of the message",
    startOffset: 6,
    endOffset: 13,
    prefix: "first ",
    suffix: " of the message"
  };

  const newRow = shim.makeElement("div", { "data-chat-anchor-key": "anchor-3" });
  shim.registry.set("anchor-3", newRow);
  const newText = shim.makeText("first version of the message");
  newRow.append(shim.makeElement("p").append(newText));

  const range = adapter.resolveAnchor(state);
  assert.ok(range, "expected re-anchored range");
  assert.equal(range.startContainer, newText);
  assert.equal(range.endContainer, newText);
});

test("resolveAnchor falls back to prefix/suffix occurrence when offsets drift", () => {
  const shim = createShim();
  const adapter = loadAdapter(shim);

  const row = shim.makeElement("div", { "data-chat-anchor-key": "anchor-4" });
  shim.registry.set("anchor-4", row);
  const text = shim.makeText("one two three version of the message and version again");
  row.append(shim.makeElement("p").append(text));

  const state = {
    term: "version",
    range: { toString: () => "stale" },
    dsh: {
      anchorKey: "anchor-4",
      selectedText: "version",
      startOffset: 15,
      endOffset: 22,
      prefix: "and ",
      suffix: " again"
    }
  };

  const range = adapter.resolveAnchor(state);
  assert.ok(range, "expected fallback range");
  assert.equal(range.startContainer, text);
  assert.equal(range.toString(), "version");
});

test("resolveAnchor returns null for missing rows", () => {
  const shim = createShim();
  const adapter = loadAdapter(shim);
  const state = {
    term: "version",
    range: { toString: () => "stale" },
    dsh: { anchorKey: "gone", selectedText: "version", startOffset: 0, endOffset: 7 }
  };
  assert.equal(adapter.resolveAnchor(state), null);
});

test("currentSessionId and currentWorkspaceId tolerate missing ctx", () => {
  const shim = createShim();
  const adapter = loadAdapter(shim, null);
  assert.equal(adapter.currentSessionId(), null);
  assert.equal(adapter.currentWorkspaceId(), null);
});
