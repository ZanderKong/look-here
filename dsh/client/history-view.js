(function exposeDshHistoryView(global) {
  function constantsRef() {
    return global.InlineAIConstants;
  }

  function translate(key, params, language) {
    const C = constantsRef();
    return C ? C.t(key, params, language) : key;
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalize(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function snippet(text, length) {
    const clean = normalize(text);
    return clean.length > length ? `${clean.slice(0, length)}...` : clean;
  }

  function formatDateTime(value, language) {
    if (!value) {
      return translate("history.unknownTime", null, language);
    }
    return new Date(value).toLocaleString();
  }

  function renderStoredMarkdown(value) {
    const escaped = escapeHtml(value);
    return `<p>${escaped
      .replace(/```([\s\S]*?)```/g, "<pre><code>$1</code></pre>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\n{2,}/g, "</p><p>")
      .replace(/\n/g, "<br>")}</p>`;
  }

  function buildGroups(memories) {
    const map = new Map();
    Object.values(memories || {})
      .filter((memory) => memory?.saved)
      .forEach((memory) => {
        const key = memory.termKey || normalize(memory.term).toLowerCase();
        const group = map.get(key) || { key, term: memory.term, memories: [], cards: [] };
        group.memories.push(memory);
        (memory.cards || []).forEach((card) => {
          group.cards.push({ ...card, memory });
        });
        map.set(key, group);
      });

    return Array.from(map.values())
      .map((group) => ({
        ...group,
        cards: group.cards.sort((a, b) => (b.savedAt || b.createdAt || 0) - (a.savedAt || a.createdAt || 0)),
        latestMemory: group.memories.sort((a, b) => (b.updatedAt || b.savedAt || 0) - (a.updatedAt || a.savedAt || 0))[0]
      }))
      .sort((a, b) => (b.latestMemory?.updatedAt || b.latestMemory?.savedAt || 0) - (a.latestMemory?.updatedAt || a.latestMemory?.savedAt || 0));
  }

  function searchableText(group) {
    return normalize([
      group.term,
      ...group.memories.flatMap((memory) => [memory.pageTitle, memory.pageUrl, memory.siteHost]),
      ...group.cards.flatMap((card) => [card.query, card.response])
    ].join(" ")).toLowerCase();
  }

  function filterGroups(items, { query = "", scope = "all", activePageUrl = "", activeHost = "" } = {}) {
    const normalizedQuery = normalize(query).toLowerCase();
    return items
      .filter((group) => !normalizedQuery || searchableText(group).includes(normalizedQuery))
      .filter((group) => {
        if (scope === "currentPage") {
          return activePageUrl && group.memories.some((memory) => memory.pageUrl === activePageUrl);
        }
        if (scope === "currentSite") {
          return activeHost && group.memories.some((memory) => memory.siteHost === activeHost);
        }
        if (scope === "global") {
          return group.memories.some((memory) => memory.scope === "all");
        }
        return true;
      });
  }

  function renderCards(cards, language) {
    return `
      <div class="answer-list">
        ${cards.map((card) => `
          <article class="answer-card">
            <header>
              <h3>${escapeHtml(card.kind === "excerpt" ? translate("history.excerptAnswer", null, language) : translate("history.fullAnswer", null, language))}</h3>
              <p class="meta">${escapeHtml(formatDateTime(card.savedAt || card.createdAt || card.memory?.savedAt, language))}</p>
            </header>
            <div class="answer-content">${renderStoredMarkdown(card.response || translate("history.noAnswer", null, language))}</div>
            ${(card.followups || []).map((item) => `
              <section class="followup"><strong>${escapeHtml(item.query || translate("history.followup", null, language))}</strong><div class="answer-content">${renderStoredMarkdown(item.response || "")}</div></section>
            `).join("")}
          </article>
        `).join("")}
      </div>
    `;
  }

  function renderGroup(group, { expanded = false, language = "zh" } = {}) {
    const latest = group.cards[0] || {};
    const memory = latest.memory || group.latestMemory || {};
    return `
      <article class="memory${expanded ? " expanded" : ""}" data-term-key="${escapeHtml(group.key)}">
        <button class="memory-toggle" type="button" data-action="toggle-expand" aria-expanded="${expanded}" aria-label="${escapeHtml(expanded ? translate("history.collapse", null, language) : translate("history.expand", null, language))}">
          <span><strong class="term">${escapeHtml(group.term || "")}</strong><span class="summary-text">${escapeHtml(snippet(latest.response || translate("history.noSummary", null, language), 260))}</span></span>
          <span class="caret" aria-hidden="true">⌄</span>
        </button>
        <p class="meta"><span>${escapeHtml(memory.siteHost || translate("history.unknownSite", null, language))}</span><span>${escapeHtml(formatDateTime(memory.savedAt || latest.createdAt, language))}</span><span>${escapeHtml(translate("history.linkedLocations", { count: group.memories.length }, language))}</span><span>${escapeHtml(translate("history.answerCount", { count: group.cards.length }, language))}</span></p>
        ${expanded ? `<div class="memory-body">${renderCards(group.cards, language)}<div class="card-actions"><button class="button" type="button" data-action="copy-group">${escapeHtml(translate("history.copy", null, language))}</button><button class="button" type="button" data-action="delete-group">${escapeHtml(translate("history.delete", null, language))}</button></div></div>` : ""}
      </article>
    `;
  }

  function annotationSearchText(batch, language) {
    const A = global.InlineAIAnnotations;
    const payload = A ? A.buildAnnotationPrompt(batch, language) : "";
    return normalize([batch.pageTitle, batch.pageUrl, batch.siteHost, payload, ...(batch.items || []).flatMap((item) => [item.quote, item.note])].join(" ")).toLowerCase();
  }

  function renderAnnotationBatch(batch, { expanded = false, language = "zh" } = {}) {
    const A = global.InlineAIAnnotations;
    const payload = A ? A.buildAnnotationPrompt(batch, language) : "";
    return `<article class="memory${expanded ? " expanded" : ""}" data-batch-id="${escapeHtml(batch.id)}">
      <button class="memory-toggle" type="button" data-action="toggle-annotation" aria-expanded="${expanded}" aria-label="${escapeHtml(expanded ? translate("history.collapse", null, language) : translate("history.expand", null, language))}">
        <span><strong class="term">${escapeHtml(batch.pageTitle || batch.siteHost || batch.pageUrl)}</strong><span class="summary-text">${escapeHtml(snippet(payload, 280))}</span></span>
        <span class="caret" aria-hidden="true">⌄</span>
      </button>
      <p class="meta"><span>${escapeHtml(batch.siteHost || translate("history.unknownSite", null, language))}</span><span>${escapeHtml(formatDateTime(batch.updatedAt || batch.createdAt, language))}</span><span class="badge">${escapeHtml(translate(A ? A.statusLabelKey(batch.status) : "history.annotationStatus", null, language))}</span><span>${batch.items.length}</span></p>
      ${expanded ? `<div class="memory-body"><div class="annotation-items">${batch.items.map((item, index) => `<article class="annotation-item"><strong>${index + 1}</strong><blockquote>${escapeHtml(item.quote)}</blockquote><p>${escapeHtml(item.note)}</p></article>`).join("")}</div><div class="card-actions"><button class="button" type="button" data-action="copy-annotation">${escapeHtml(translate("history.copy", null, language))}</button><button class="button danger" type="button" data-action="delete-annotation-batch">${escapeHtml(translate("history.delete", null, language))}</button></div></div>` : ""}
    </article>`;
  }

  function groupToText(group, language) {
    return [
      translate("history.term", { term: group.term }, language),
      translate("history.source", { source: group.latestMemory?.pageTitle || group.latestMemory?.pageUrl || "" }, language),
      "",
      ...group.cards.map((card) => [
        card.kind === "excerpt" ? translate("history.excerptAnswer", null, language) : translate("history.fullAnswer", null, language),
        card.response || "",
        ...(card.followups || []).flatMap((item) => [
          translate("history.followupLabel", { query: item.query || "" }, language),
          translate("history.answerLabel", { answer: item.response || "" }, language)
        ])
      ].join("\n"))
    ].join("\n\n");
  }

  global.InlineAIHistoryView = Object.freeze({
    buildGroups,
    filterGroups,
    renderGroup,
    renderCards,
    renderAnnotationBatch,
    renderStoredMarkdown,
    groupToText,
    annotationSearchText,
    searchableText,
    snippet,
    normalize,
    formatDateTime,
    escapeHtml
  });
})(globalThis);
