(function exposeDshComposerAdapter(global) {
  function seatElement() {
    const dom = global.DshDom;
    if (!dom) return null;
    return document.querySelector(dom.composerSeatSelector);
  }

  function hitTest(x, y) {
    const seat = seatElement();
    if (!seat) return null;
    const rect = seat.getBoundingClientRect();
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null;
    return {
      root: seat,
      rect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height
      },
      adapterId: "dsh-input-machine"
    };
  }

  function inputForCurrentSession() {
    const ctx = global.__LOOK_HERE_DSH_CONTEXT__;
    const conversation = ctx?.get?.("conversation");
    const sessions = ctx?.get?.("sessions");
    if (!conversation?.input || !sessions?.binding) return null;
    const adapter = global.DshSelectionAdapter;
    const sessionId = adapter?.currentSessionId?.() || null;
    if (!sessionId) return null;
    const binding = sessions.binding(sessionId);
    if (!binding) return null;
    try {
      return conversation.input.for(binding.ctx);
    } catch (_) {
      return null;
    }
  }

  async function insertText(text) {
    try {
      const input = inputForCurrentSession();
      if (!input) {
        return { ok: false, adapterId: "dsh-input-machine" };
      }
      const snapshot = input.state.getSnapshot();
      const base = String(snapshot.draft || "").replace(/[\s\u00A0]+$/, "");
      const next = base === "" ? text : `${base}\n\n${text}`;
      input.setDraft(next);
      return { ok: true, adapterId: "dsh-input-machine" };
    } catch (_) {
      return { ok: false, adapterId: "dsh-input-machine" };
    }
  }

  global.DshComposerAdapter = Object.freeze({ hitTest, insertText });
})(globalThis);
