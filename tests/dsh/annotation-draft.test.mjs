import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync("dsh/client/composer-adapter.js", "utf8");

function loadAdapter({ draft = "", sessionId = "sess-1", bindingMissing = false, inputMissing = false, seatRect = null } = {}) {
  const state = { draft, submitted: false, drafts: [draft] };
  const input = {
    state: { getSnapshot: () => ({ draft: state.draft, draftRev: 1 }) },
    setDraft(next) {
      state.draft = next;
      state.drafts.push(next);
    },
    submit() {
      state.submitted = true;
    }
  };
  const sandbox = {
    document: {
      querySelector(selector) {
        if (!seatRect || selector !== "[data-composer-seat]") return null;
        return { getBoundingClientRect: () => ({ ...seatRect }) };
      }
    },
    __LOOK_HERE_DSH_CONTEXT__: {
      get(key) {
        if (key === "conversation") {
          if (inputMissing) return undefined;
          return { input: { for() { return input; } } };
        }
        if (key === "sessions") {
          if (bindingMissing) return { binding: () => undefined };
          return { binding: (id) => (id === sessionId ? { ctx: {} } : undefined) };
        }
        return undefined;
      }
    },
    DshSelectionAdapter: { currentSessionId: () => sessionId },
    DshDom: { composerSeatSelector: "[data-composer-seat]" },
    console,
    globalThis: null
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox);
  return { adapter: sandbox.DshComposerAdapter, state };
}

test("insertText appends the annotation batch to an existing draft without submitting", async () => {
  const { adapter, state } = loadAdapter({ draft: "帮我检查一下代码\n" });
  const result = await adapter.insertText("我对上面的回答有几处批注：\n\n- 原文：「x」\n  我的批注：y");
  assert.equal(result.ok, true);
  assert.equal(state.draft, "帮我检查一下代码\n\n我对上面的回答有几处批注：\n\n- 原文：「x」\n  我的批注：y");
  assert.equal(state.submitted, false, "drop must never submit");
});

test("insertText fills an empty draft with just the batch", async () => {
  const { adapter, state } = loadAdapter({ draft: "" });
  const result = await adapter.insertText("annotation payload");
  assert.equal(result.ok, true);
  assert.equal(state.draft, "annotation payload");
  assert.equal(state.submitted, false);
});

test("insertText trims trailing whitespace of the existing draft before appending", async () => {
  const { adapter, state } = loadAdapter({ draft: "现有草稿\u00A0 " });
  await adapter.insertText("payload");
  assert.equal(state.draft, "现有草稿\n\npayload");
});

test("insertText fails softly when the session binding is missing", async () => {
  const { adapter } = loadAdapter({ bindingMissing: true });
  const result = await adapter.insertText("payload");
  assert.equal(result.ok, false);
  assert.equal(result.adapterId, "dsh-input-machine");
});

test("insertText fails softly when the input machine is unavailable", async () => {
  const { adapter } = loadAdapter({ inputMissing: true });
  const result = await adapter.insertText("payload");
  assert.equal(result.ok, false);
});

test("hitTest reports the composer seat rect only when the point is inside it", () => {
  const { adapter } = loadAdapter({});
  assert.equal(adapter.hitTest(10, 10), null, "no seat element in the shim");

  const withSeat = loadAdapter({
    seatRect: { left: 100, top: 200, right: 500, bottom: 320, width: 400, height: 120 }
  }).adapter;
  const inside = withSeat.hitTest(300, 260);
  assert.ok(inside, "point inside the seat must hit");
  assert.equal(inside.adapterId, "dsh-input-machine");
  assert.equal(inside.rect.width, 400);
  assert.equal(withSeat.hitTest(50, 260), null, "point left of the seat must miss");
  assert.equal(withSeat.hitTest(600, 260), null, "point right of the seat must miss");
  assert.equal(withSeat.hitTest(300, 100), null, "point above the seat must miss");
});
