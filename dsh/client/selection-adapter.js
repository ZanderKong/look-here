(function exposeDshSelectionAdapter(global) {
  const SELECTOR = "[data-chat-anchor-key]";
  const IGNORED = "textarea, input, select, [contenteditable='true'], [contenteditable='']";
  const CONTEXT_PAD = 64;

  function dshCtx() {
    return global.__LOOK_HERE_DSH_CONTEXT__ || null;
  }

  function currentSessionId() {
    try {
      const ctx = dshCtx();
      const sessions = ctx?.get?.("sessions");
      if (!sessions?.list) return null;
      return sessions.list.getSnapshot().current || null;
    } catch (_) {
      return null;
    }
  }

  function currentWorkspaceId() {
    try {
      const ctx = dshCtx();
      const workspaces = ctx?.get?.("workspaces");
      if (!workspaces?.list) return null;
      return workspaces.list.getSnapshot().recentWorkspaceId || null;
    } catch (_) {
      return null;
    }
  }

  function textOffset(root, boundaryNode, boundaryOffset) {
    const range = document.createRange();
    range.selectNodeContents(root);
    try {
      range.setEnd(boundaryNode, boundaryOffset);
      return range.toString().length;
    } catch (_) {
      return -1;
    }
  }

  function textNodesOf(root) {
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (parent?.closest?.("script,style,noscript,textarea,input,[contenteditable='true']")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }

  function rangeFromOffsets(root, start, end) {
    let cursor = 0;
    let startNode = null;
    let endNode = null;
    let startOffset = 0;
    let endOffset = 0;
    for (const node of textNodesOf(root)) {
      const next = cursor + node.nodeValue.length;
      if (!startNode && start >= cursor && start <= next) {
        startNode = node;
        startOffset = Math.max(0, start - cursor);
      }
      if (end >= cursor && end <= next) {
        endNode = node;
        endOffset = Math.max(0, end - cursor);
        break;
      }
      cursor = next;
    }
    if (!startNode || !endNode) return null;
    const range = document.createRange();
    range.setStart(startNode, Math.min(startOffset, startNode.nodeValue.length));
    range.setEnd(endNode, Math.min(endOffset, endNode.nodeValue.length));
    return range;
  }

  function comparable(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function findRow(anchorKey) {
    if (!anchorKey) return null;
    try {
      return document.querySelector(`${SELECTOR}[data-chat-anchor-key="${CSS.escape(anchorKey)}"]`);
    } catch (_) {
      return null;
    }
  }

  function resolveSelection(state) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    const anchor = range.commonAncestorContainer;
    const element = anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement;
    if (!element || element.closest?.(IGNORED)) return null;
    const row = element.closest?.(SELECTOR);
    if (!row) return null;
    const anchorKey = row.getAttribute("data-chat-anchor-key") || "";
    if (!anchorKey) return null;
    const containerText = row.textContent || "";
    const startOffset = textOffset(row, range.startContainer, range.startOffset);
    const endOffset = textOffset(row, range.endContainer, range.endOffset);
    if (startOffset < 0 || endOffset < 0 || endOffset < startOffset) return null;
    return {
      dsh: {
        sessionId: currentSessionId(),
        workspaceId: currentWorkspaceId(),
        anchorKey,
        selectedText: state.term,
        containerText,
        startOffset,
        endOffset,
        prefix: containerText.slice(Math.max(0, startOffset - CONTEXT_PAD), startOffset),
        suffix: containerText.slice(endOffset, endOffset + CONTEXT_PAD)
      }
    };
  }

  function findOccurrence(root, term, prefix, suffix, startOffset) {
    const text = root.textContent || "";
    if (!term || text.indexOf(term) < 0) return null;
    const candidates = [];
    let from = 0;
    while (candidates.length < 60) {
      const at = text.indexOf(term, from);
      if (at < 0) break;
      const before = text.slice(Math.max(0, at - (prefix?.length || 0)), at);
      const after = text.slice(at + term.length, at + term.length + (suffix?.length || 0));
      const score = (prefix && before === prefix ? 2 : 0) + (suffix && after === suffix ? 1 : 0);
      candidates.push({ at, score });
      from = at + term.length;
    }
    if (!candidates.length) return null;
    candidates.sort((left, right) => right.score - left.score || Math.abs(left.at - (startOffset ?? 0)) - Math.abs(right.at - (startOffset ?? 0)));
    return rangeFromOffsets(root, candidates[0].at, candidates[0].at + term.length);
  }

  function resolveAnchor(state) {
    const meta = state?.dsh;
    if (!meta?.anchorKey) return null;
    const row = findRow(meta.anchorKey);
    if (!row) return null;
    const term = meta.selectedText || state?.term || "";
    if (Number.isFinite(meta.startOffset) && Number.isFinite(meta.endOffset)) {
      const range = rangeFromOffsets(row, meta.startOffset, meta.endOffset);
      if (range && comparable(range.toString()) === comparable(term)) return range;
    }
    const fallback = findOccurrence(row, term, meta.prefix, meta.suffix, meta.startOffset);
    if (fallback && comparable(fallback.toString()) === comparable(term)) return fallback;
    return null;
  }

  global.DshSelectionAdapter = Object.freeze({
    resolveSelection,
    resolveAnchor,
    currentSessionId,
    currentWorkspaceId,
    findRow
  });
})(globalThis);
