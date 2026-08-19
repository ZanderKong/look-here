(function inlineAiContent() {
  if (globalThis.__INLINEAI_CONTENT_LOADED__ || globalThis.__INLINEAI_CONTENT_LOADING__) {
    return;
  }

  const C = globalThis.InlineAIConstants;
  const A = globalThis.InlineAIAnnotations;
  const AR = globalThis.InlineAIAnnotationRuntime;
  const P = globalThis.InlineAIContentPerformance;
  const L = globalThis.InlineAIPanelLayout;
  const UI = globalThis.InlineAIContentUi;
  const PF = globalThis.InlineAPlatform;
  if (!C || !A || !AR || !P || !L || !UI || !PF || !PF.isAvailable()) {
    console.warn("[喏这里] Missing shared constants.");
    return;
  }
  const platform = PF.current();

  globalThis.__INLINEAI_CONTENT_LOADING__ = true;

  const {
    STORAGE_KEYS,
    MESSAGE_TYPES,
    CSS,
    LIMITS,
    mergeSettings,
    normalizeMemoryCards,
    getThemePreset,
    getEffectiveLanguage,
    t,
    isDefaultPromptQuestion,
    selectionActionForGesture
  } = C;

  const ROOT_ID = "inlineai-shadow-host";
  const STYLE_ID = "inlineai-page-highlight-style";
  const MEMORY_ID_ATTR = "data-inlineai-memory-id";
  const CARD_ID_ATTR = "data-inlineai-card-id";
  const TERM_KEY_ATTR = CSS.highlightAttribute;
  const MEMORY_SELECTOR = `mark.${CSS.highlightClass}, mark.${CSS.localHighlightClass}`;
  const LONG_PRESS_MS = 430;

  let uiMountRoot = null;

  let settings = mergeSettings();
  let memories = {};
  let host = null;
  let shadow = null;
  let bubble = null;
  let panel = null;
  let panelLayer = null;
  let interactionStack = null;
  let answerSurface = null;
  let composerSurface = null;
  let threadHeader = null;
  let quoteChip = null;
  let collapsedThreadClose = null;
  let inputRow = null;
  let annotationActionSurface = null;
  let sendActionSurface = null;
  let composerError = null;
  let toast = null;
  let historyHint = null;
  let historyHintLine = null;
  let selectionState = null;
  let panelState = null;
  let activePort = null;
  let activePanelId = "";
  let panelZIndex = 10;
  const interactionPanels = new Map();
  let hoverHintTimer = null;
  let hoverHintHideTimer = null;
  let hoverHintState = null;
  let bubblePressState = null;
  let dragState = null;
  let resizeState = null;
  let suppressPanelHeaderClick = false;
  let suppressOutsideCloseUntil = 0;
  let annotationPanelState = { collapsed: false, editingAnnotationId: "" };
  let annotationBatches = {};
  let activeAnnotationBatches = {};
  let activeAnnotationBatch = null;
  let annotationRanges = new Map();
  let annotationRectCache = [];
  let annotationBasket = null;
  let morphGhost = null;
  let morphAnimation = null;
  let annotationHighlightLayer = null;
  let editorDropTarget = null;
  let annotationBasketTimer = null;
  let annotationBasketCompactTimer = null;
  let annotationBasketExpandedUntil = 0;
  let lastLocalAnnotationWrite = null;
  let annotationFrame = 0;
  let annotationMutationTimer = null;
  let annotationObserver = null;
  let annotationResizeObserver = null;
  let annotationInteraction = null;
  let annotationDropEditor = null;
  let annotationViewportListenersBound = false;
  let annotationDragListenersBound = false;
  let annotationPasteListenersBound = false;
  let lastKnownHref = hostPageIdentity();
  let pendingPasteSignal = null;
  let memoryIndex = { candidates: [], hasCandidates: false };
  let hoverListenerBound = false;
  let dragMoveBound = false;
  let annotationReloadTimer = null;
  let fullUiReady = false;
  const hoverThrottle = P.createLatestThrottle({
    delay: 110,
    callback: (point) => updateHistoryHint(point)
  });

  init().catch((error) => {
    console.warn("[喏这里] Init failed:", error);
    globalThis.__INLINEAI_CONTENT_LOADING__ = false;
  });

  async function init() {
    const stored = await platform.storage.get([
      STORAGE_KEYS.settings, STORAGE_KEYS.memories,
      STORAGE_KEYS.annotationBatches, STORAGE_KEYS.activeAnnotationBatches
    ]);
    settings = mergeSettings(stored[STORAGE_KEYS.settings]);
    memories = normalizeMemoryCards(stored[STORAGE_KEYS.memories] || {});
    annotationBatches = stored[STORAGE_KEYS.annotationBatches] || {};
    activeAnnotationBatches = stored[STORAGE_KEYS.activeAnnotationBatches] || {};
    rebuildMemoryIndex();

    globalThis.__INLINEAI_CONTENT_LOADED__ = true;
    globalThis.__INLINEAI_CONTENT_LOADING__ = false;

    createShadowUi();
    injectMemoryStyle();
    bindEvents();
    platform.navigation.openOnboarding().catch(() => {});
    await loadActiveAnnotationBatch();
  }

  function createShadowUi() {
    host = document.getElementById(ROOT_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = ROOT_ID;
      host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
      (uiMountRoot || document.documentElement).appendChild(host);
    }
    shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { --iai-accent: #2563eb; --iai-accent-rgb: 37, 99, 235; font-family: ui-sans-serif, system-ui, sans-serif; }
        .hidden { display: none !important; }
        #bubble { position:fixed; width:16px; height:16px; border:2px solid rgba(255,253,247,.92); border-radius:50%; background:var(--iai-accent); color:transparent; cursor:pointer; box-shadow:0 0 0 5px rgba(var(--iai-accent-rgb),.16),0 8px 18px rgba(61,50,42,.22); pointer-events:auto; }
        #toast { position:fixed; right:16px; bottom:16px; max-width:min(360px,calc(100vw - 32px)); padding:10px 12px; border-radius:10px; background:#1f2937; color:#fff; pointer-events:auto; }
      </style>
      <button id="bubble" class="hidden" type="button" title="${escapeHtml(bubbleActionLabel())}" aria-label="${escapeHtml(bubbleActionLabel())}"></button>
      <div id="toast" class="hidden"></div>
    `;
    bubble = shadow.getElementById("bubble");
    toast = shadow.getElementById("toast");
    applyThemeVars();
    updateLocalizedShellLabels();
  }

  function ensureFullUi() {
    if (fullUiReady) return;
    const bubbleState = bubble && {
      hidden: bubble.classList.contains("hidden"),
      left: bubble.style.left,
      top: bubble.style.top,
      title: bubble.title,
      label: bubble.getAttribute("aria-label")
    };
    host = document.getElementById(ROOT_ID);
    if (!host) {
      host = document.createElement("div");
      host.id = ROOT_ID;
      host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
      (uiMountRoot || document.documentElement).appendChild(host);
    }

    shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host {
          color-scheme: light;
          --iai-panel-x: 16px;
          --iai-ink: #1f2937;
          --iai-muted: #667085;
          --iai-line: rgba(31, 41, 55, 0.12);
          --iai-paper: #ffffff;
          --iai-wash: #f6f8fb;
          --iai-interaction-ink: #28231f;
          --iai-interaction-muted: #7a736c;
          --iai-interaction-line: rgba(48, 42, 37, 0.12);
          --iai-interaction-paper: rgba(255, 255, 255, 0.985);
          --iai-interaction-shadow: 0 18px 48px rgba(43, 35, 29, 0.13), 0 3px 12px rgba(43, 35, 29, 0.07);
          --iai-accent: #2563eb;
          --iai-accent-strong: #1d4ed8;
          --iai-accent-rgb: 37, 99, 235;
          --iai-accent-soft: rgba(37, 99, 235, 0.14);
          --iai-orange: #f97316;
          --iai-blue: #dbeafe;
          --iai-warn: #b42318;
          --iai-shadow: 0 20px 56px rgba(15, 23, 42, 0.16), 0 3px 12px rgba(15, 23, 42, 0.1);
          font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        * { box-sizing: border-box; }
        .hidden { display: none !important; }
        #bubble {
          position: fixed;
          width: 16px;
          height: 16px;
          border: 2px solid rgba(255, 253, 247, 0.92);
          border-radius: 50%;
          background: var(--iai-accent);
          color: transparent;
          cursor: pointer;
          box-shadow: 0 0 0 5px rgba(var(--iai-accent-rgb), 0.16), 0 8px 18px rgba(61, 50, 42, 0.22);
          pointer-events: auto;
          transform-origin: center;
          animation: dot-rise 150ms ease-out;
          transition: width 180ms ease, border-radius 180ms ease, transform 130ms ease, box-shadow 130ms ease;
        }
        #bubble:hover,
        #bubble:focus-visible {
          outline: 2px solid rgba(var(--iai-accent-rgb), 0.26);
          outline-offset: 3px;
          transform: translateY(-1px) scale(1.12);
        }
        #bubble.press-hold {
          width: 18px;
          height: 18px;
          border-radius: 999px;
          background: var(--iai-accent);
          border-color: rgba(255, 253, 247, 0.95);
          transform: translateY(-2px) scale(1.24);
        }
        #bubble.press-hold::before {
          content: "";
          position: absolute;
          inset: -8px;
          border: 2px solid rgba(var(--iai-accent-rgb), 0.18);
          border-radius: 50%;
          animation: dot-hold 430ms linear forwards;
        }
        #bubble.press-hold::after {
          content: none;
        }
        #morph-ghost {
          position: fixed;
          z-index: 200;
          display: block;
          border: 1px solid rgba(var(--iai-accent-rgb), 0.22);
          border-radius: 999px;
          background: var(--iai-interaction-paper);
          box-shadow: var(--iai-interaction-shadow);
          pointer-events: none;
          transform-origin: center;
        }
        #morph-ghost.answer { border-radius: 26px; }
        #morph-ghost.composer { border-radius: 999px; }
        #morph-ghost.drawer {
          border-radius: 18px;
          background: var(--iai-paper);
          box-shadow: var(--iai-shadow);
        }
        .morph-pending { visibility: hidden !important; }
        .interaction-stack.morph-reveal > * { animation: morph-content-in 130ms ease-out both; }
        @keyframes morph-content-in {
          from { opacity: 0; transform: translateY(4px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes dot-rise {
          from { opacity: 0; transform: translate(4px, 5px) scale(0.55); }
          to { opacity: 1; transform: translate(0, 0) scale(1); }
        }
        @keyframes dot-hold {
          from { transform: scale(0.65); opacity: 0.35; }
          to { transform: scale(1.2); opacity: 0.9; }
        }
        .surface {
          position: fixed;
          display: grid;
          grid-template-rows: auto minmax(0, 1fr);
          width: min(540px, calc(100vw - 24px));
          min-width: min(320px, calc(100vw - 24px));
          min-height: 120px;
          max-height: min(680px, calc(100vh - 24px));
          border: 1px solid var(--iai-line);
          border-radius: 8px;
          background: linear-gradient(180deg, #ffffff 0%, var(--iai-wash) 100%);
          background-color: var(--iai-paper);
          box-shadow: var(--iai-shadow);
          overflow: hidden;
          pointer-events: auto;
        }
        .interaction-stack {
          position: fixed;
          display: grid;
          width: min(560px, calc(100vw - 24px));
          min-width: min(320px, calc(100vw - 24px));
          max-height: calc(100vh - 24px);
          color: var(--iai-interaction-ink);
          pointer-events: none;
        }
        .interaction-stack > * { pointer-events: auto; }
        .thread-header {
          display: inline-flex;
          align-items: center;
          justify-self: start;
          gap: 6px;
          max-width: 100%;
          margin: 0 0 10px;
        }
        .quote-chip {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          max-width: 100%;
          border: 1px solid rgba(var(--iai-accent-rgb), 0.18);
          border-radius: 999px;
          padding: 6px 10px;
          overflow: hidden;
          color: var(--iai-interaction-muted);
          background: rgba(255, 255, 255, 0.9);
          box-shadow: 0 5px 14px rgba(43, 35, 29, 0.05);
          font: 600 12px/1.2 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          text-overflow: ellipsis;
          white-space: nowrap;
          cursor: grab;
          transition: background 120ms ease, border-color 120ms ease, box-shadow 120ms ease;
        }
        .quote-chip-label { overflow: hidden; text-overflow: ellipsis; }
        .quote-chip::before {
          content: "";
          width: 6px;
          height: 6px;
          flex: 0 0 auto;
          border-radius: 50%;
          background: var(--iai-accent);
        }
        .quote-chip-toggle-icon {
          width: 14px;
          height: 14px;
          flex: 0 0 auto;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.8;
          stroke-linecap: round;
          stroke-linejoin: round;
          transition: transform 140ms ease;
        }
        .quote-chip:hover:not(:disabled),
        .quote-chip:focus-visible:not(:disabled) {
          outline: none;
          border-color: var(--iai-accent-border, rgba(var(--iai-accent-rgb), 0.34));
          background: var(--iai-accent-soft);
          box-shadow: 0 0 0 3px var(--iai-accent-soft), 0 5px 14px rgba(43, 35, 29, 0.05);
        }
        .quote-chip:active:not(:disabled) { cursor: grabbing; }
        .quote-chip:disabled { cursor: default; }
        .quote-chip:disabled .quote-chip-toggle-icon { display: none; }
        .collapsed-thread-close {
          display: inline-flex;
          width: 28px;
          height: 28px;
          align-items: center;
          justify-content: center;
          border: 0;
          padding: 0;
          color: var(--iai-interaction-muted);
          background: transparent;
          cursor: pointer;
          font: 20px/1 ui-sans-serif, system-ui, sans-serif;
        }
        .collapsed-thread-close:hover,
        .collapsed-thread-close:focus-visible { outline: none; color: var(--iai-accent-strong); }
        .input-row {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 44px 44px;
          gap: 8px;
          align-items: start;
        }
        .input-row.send-only { grid-template-columns: minmax(0, 1fr) 44px; }
        .input-shell {
          width: 100%;
          min-height: 44px;
          border: 1px solid rgba(48, 42, 37, 0.13);
          border-radius: 999px;
          padding: 6px 14px;
          background: var(--iai-interaction-paper);
          box-shadow: var(--iai-interaction-shadow);
          transition: border-color 140ms ease, box-shadow 140ms ease;
        }
        .input-shell:focus-within {
          border-color: var(--iai-accent-border, rgba(var(--iai-accent-rgb), 0.34));
          box-shadow: 0 0 0 3px var(--iai-accent-soft), var(--iai-interaction-shadow);
        }
        .input-shell textarea {
          width: 100%;
          min-height: 30px;
          height: 30px;
          max-height: 96px;
          border: 0;
          outline: 0;
          padding: 5px 0 3px;
          resize: none;
          overflow: auto;
          background: transparent;
          box-shadow: none;
          color: var(--iai-interaction-ink);
          font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        .input-shell textarea::placeholder { color: #aaa49d; }
        .round-action {
          display: grid;
          width: 44px;
          height: 44px;
          min-height: 44px;
          place-items: center;
          border: 1px solid var(--iai-interaction-line);
          border-radius: 999px;
          padding: 0;
          cursor: pointer;
          box-shadow: 0 7px 18px rgba(43, 35, 29, 0.09);
          transition: transform 120ms ease, background 120ms ease, border-color 120ms ease, box-shadow 120ms ease;
        }
        .round-action.annotate {
          color: var(--iai-accent-strong);
          border-color: var(--iai-accent-border, rgba(var(--iai-accent-rgb), 0.26));
          background: var(--iai-interaction-paper);
        }
        .round-action.send {
          color: var(--iai-accent-foreground, #fff);
          border-color: var(--iai-accent-border, rgba(var(--iai-accent-rgb), 0.62));
          background: var(--iai-accent);
        }
        .round-action:hover,
        .round-action:focus-visible { outline: none; transform: translateY(-1px); }
        .round-action:focus-visible { box-shadow: 0 0 0 3px var(--iai-accent-soft), 0 7px 18px rgba(43, 35, 29, 0.09); }
        .round-action.annotate:hover { background: var(--iai-accent-soft); }
        .round-action.send:hover { background: var(--iai-accent-strong); }
        .round-action:active { transform: scale(0.97); }
        .round-action:disabled { cursor: wait; }
        .input-shell textarea[readonly] { cursor: default; }
        .action-icon {
          width: 18px;
          height: 18px;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.8;
          stroke-linecap: round;
          stroke-linejoin: round;
        }
        .interaction-hint {
          min-height: 22px;
          margin: 0;
          padding: 8px 2px 0;
          color: var(--iai-interaction-muted);
          font: 600 12px/1.4 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        .interaction-hint.error { color: var(--iai-warn); }
        .response-stack {
          position: relative;
          display: grid;
          gap: 10px;
          width: 100%;
          max-height: min(520px, calc(100vh - 108px));
          margin-top: 12px;
          padding: 0;
          overflow: auto;
        }
        .response-card {
          --card-radius: 26px;
          --corner-icon-size: 16px;
          --corner-control-inset: calc(var(--card-radius) - (var(--corner-icon-size) / 2));
          position: relative;
          display: block;
          min-width: 0;
          border: 1px solid rgba(48, 42, 37, 0.09);
          border-radius: var(--card-radius);
          padding: 18px 34px 22px 20px;
          background: var(--iai-interaction-paper);
          box-shadow: 0 2px 10px rgba(43, 35, 29, 0.035);
          animation: response-card-in 180ms ease-out;
        }
        @keyframes response-card-in {
          from { transform: translateY(6px); }
          to { transform: translateY(0); }
        }
        .response-meta { display: block; margin-bottom: 10px; color: var(--iai-accent-strong); }
        .response-question {
          display: block;
          width: 100%;
          min-width: 0;
          overflow: hidden;
          border: 0;
          padding: 0 18px 0 0;
          color: var(--iai-accent-strong);
          background: transparent;
          cursor: default;
          font: 650 14px/1.72 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          text-align: left;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .response-close,
        .response-favourite {
          position: absolute;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: var(--corner-icon-size);
          height: var(--corner-icon-size);
          margin: 0;
          border: 0;
          padding: 0;
          color: var(--iai-interaction-muted);
          background: transparent;
          box-shadow: none;
          cursor: pointer;
          transition: color 120ms ease, transform 120ms ease;
        }
        .response-close { top: var(--corner-control-inset); right: var(--corner-control-inset); font-size: 18px; line-height: 1; }
        .response-favourite { right: var(--corner-control-inset); bottom: var(--corner-control-inset); }
        .response-close:hover,
        .response-close:focus-visible,
        .response-favourite:hover,
        .response-favourite:focus-visible { outline: none; color: var(--iai-accent-strong); transform: scale(1.08); }
        .response-favourite.active { color: var(--iai-accent); }
        .response-favourite:disabled { cursor: wait; }
        .save-icon { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linejoin: round; }
        .response-body { min-height: 28px; color: var(--iai-interaction-ink); font: 14px/1.68 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; }
        .response-card .response { border: 0; padding: 0; background: transparent; color: inherit; font: inherit; }
        .response-card .response pre { max-width: 100%; }
        .response-card .response.streaming::after {
          content: "";
          display: inline-block;
          width: 2px;
          height: 1em;
          margin-left: 3px;
          vertical-align: -0.12em;
          background: var(--iai-accent);
          animation: response-caret 800ms steps(1, end) infinite;
        }
        @keyframes response-caret { 50% { opacity: 0; } }
        .interaction-stack.answer-collapsed > :not(.thread-header) { display: none !important; }
        .interaction-stack.answer-collapsed .thread-header { margin-bottom: 0; }
        .interaction-stack.answer-collapsed .quote-chip-toggle-icon { transform: rotate(180deg); }
        .surface.collapsed {
          width: auto !important;
          min-width: 150px;
          height: auto !important;
          min-height: 0;
          grid-template-rows: auto;
        }
        .surface.collapsed .surface-body,
        .surface.collapsed .resize-handle {
          display: none;
        }
        .surface-header {
          display: grid;
          grid-template-columns: 1fr auto;
          gap: 8px;
          align-items: center;
          border-bottom: 1px solid var(--iai-line);
          min-height: 44px;
          padding: 8px var(--iai-panel-x);
          cursor: grab;
          user-select: none;
        }
        .surface-header:active { cursor: grabbing; }
        .eyebrow {
          display: block;
          margin-bottom: 3px;
          color: var(--iai-accent-strong);
          font: 700 11px/1.2 ui-sans-serif, system-ui, sans-serif;
        }
        .term-title {
          max-width: min(430px, calc(100vw - 112px));
          margin: 0;
          color: var(--iai-ink);
          font: 650 16px/1.3 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .header-actions,
        .actions {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          align-items: center;
        }
        .surface-body {
          display: grid;
          gap: 12px;
          max-height: calc(min(680px, 100vh - 24px) - 56px);
          overflow: auto;
          padding: 14px var(--iai-panel-x) 16px;
        }
        .button,
        .icon-button,
        .scope-select {
          border: 1px solid rgba(31, 41, 55, 0.14);
          border-radius: 8px;
          background: rgba(255, 255, 255, 0.84);
          color: var(--iai-ink);
          cursor: pointer;
          font: 650 13px/1 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0;
          transition: background 140ms ease, border-color 140ms ease, box-shadow 140ms ease, color 140ms ease, transform 140ms ease;
        }
        .button {
          min-height: 34px;
          padding: 8px 12px;
        }
        .button.primary {
          border-color: rgba(var(--iai-accent-rgb), 0.34);
          background: var(--iai-accent);
          color: white;
        }
        .button.danger { color: var(--iai-warn); }
        .button:hover,
        .button:focus-visible,
        .icon-button:hover,
        .icon-button:focus-visible {
          outline: none;
          border-color: rgba(var(--iai-accent-rgb), 0.28);
          box-shadow: 0 8px 20px rgba(15, 23, 42, 0.12);
          transform: translateY(-1px);
        }
        .button.primary:hover,
        .button.primary:focus-visible {
          background: var(--iai-accent-strong);
        }
        .icon-button {
          display: grid;
          place-items: center;
          width: 28px;
          height: 28px;
          border-color: transparent;
          background: transparent;
          color: var(--iai-muted);
          font-size: 20px;
          line-height: 1;
        }
        .scope-select {
          min-height: 34px;
          padding: 0 8px;
        }
        textarea {
          width: 100%;
          min-height: 24px;
          max-height: 60px;
          resize: none;
          overflow: auto;
          border: 0;
          border-radius: 0;
          padding: 4px 0;
          background: transparent;
          color: var(--iai-ink);
          font: 14px/1.45 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0;
        }
        textarea::placeholder {
          color: #8a94a6;
        }
        textarea:focus { outline: none; }
        .response {
          border: 1px solid var(--iai-line);
          border-radius: 8px;
          padding: 12px;
          background: #ffffff;
          color: var(--iai-ink);
          font: 14px/1.7 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0;
          overflow-wrap: anywhere;
        }
        .more-wrap {
          position: relative;
        }
        .more-menu {
          position: absolute;
          right: 0;
          bottom: calc(100% + 6px);
          display: grid;
          gap: 6px;
          min-width: 176px;
          border: 1px solid var(--iai-line);
          border-radius: 8px;
          padding: 8px;
          background: var(--iai-paper);
          box-shadow: 0 12px 28px rgba(23, 23, 23, 0.16);
          z-index: 2;
        }
        .response:empty::before {
          content: var(--iai-waiting-text);
          color: var(--iai-muted);
        }
        .response p { margin: 0 0 9px; }
        .response p:last-child { margin-bottom: 0; }
        .response ul { margin: 6px 0 10px 18px; padding: 0; }
        .response li { margin: 4px 0; }
        .response code {
          border-radius: 5px;
          padding: 1px 4px;
          background: rgba(23, 23, 23, 0.08);
          font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        }
        .response pre {
          margin: 8px 0;
          overflow: auto;
          border-radius: 8px;
          padding: 9px;
          background: #111827;
          color: #f9fafb;
        }
        .notice {
          border-left: 3px solid var(--iai-accent);
          padding: 8px 10px;
          background: rgba(var(--iai-accent-rgb), 0.08);
          color: var(--iai-muted);
          font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        .error {
          border-left-color: var(--iai-warn);
          background: rgba(180, 35, 24, 0.08);
          color: #7a271a;
        }
        .resize-handle {
          position: absolute;
          width: 16px;
          height: 16px;
          pointer-events: auto;
        }
        .resize-handle[data-resize="nw"] { left: 0; top: 0; cursor: nwse-resize; }
        .resize-handle[data-resize="ne"] { right: 0; top: 0; cursor: nesw-resize; }
        .resize-handle[data-resize="sw"] { left: 0; bottom: 0; cursor: nesw-resize; }
        .resize-handle[data-resize="se"] { right: 0; bottom: 0; cursor: nwse-resize; }
        #toast {
          position: fixed;
          right: 16px;
          bottom: 16px;
          max-width: min(320px, calc(100vw - 32px));
          border: 1px solid rgba(var(--iai-accent-rgb), 0.25);
          border-radius: 8px;
          padding: 10px 12px;
          background: var(--iai-paper);
          box-shadow: 0 12px 32px rgba(23, 23, 23, 0.18);
          color: var(--iai-ink);
          font: 13px/1.35 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          pointer-events: none;
        }
        #history-hint-line {
          position: fixed;
          height: 2px;
          min-width: 12px;
          border-radius: 999px;
          background-image: repeating-linear-gradient(90deg, rgba(94, 94, 94, 0.62) 0 2px, transparent 2px 6px);
          pointer-events: none;
        }
        #history-hint {
          position: fixed;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          max-width: min(160px, calc(100vw - 24px));
          border: 1px solid rgba(var(--iai-accent-rgb), 0.26);
          border-radius: 999px;
          padding: 5px 9px;
          background: var(--iai-paper);
          color: var(--iai-ink);
          box-shadow: 0 10px 26px rgba(23, 23, 23, 0.14);
          cursor: pointer;
          pointer-events: auto;
          font: 650 12px/1.2 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0;
        }
        #history-hint::before {
          content: "";
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: var(--iai-accent);
          margin-right: 6px;
          flex: 0 0 auto;
        }
        #history-hint span {
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        #history-hint:hover,
        #history-hint:focus-visible {
          outline: 3px solid rgba(var(--iai-accent-rgb), 0.18);
          outline-offset: 2px;
        }
        #annotation-highlight-layer,
        #editor-drop-target {
          position: fixed;
          inset: 0;
          pointer-events: none;
        }
        .annotation-highlight {
          position: fixed;
          border-radius: 3px;
          background: rgba(var(--iai-accent-rgb), 0.2);
          box-shadow: inset 0 -2px 0 rgba(var(--iai-accent-rgb), 0.58);
          pointer-events: none;
        }
        #annotation-basket {
          position: fixed;
          right: 16px;
          bottom: 16px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 0;
          max-width: min(390px, calc(100vw - 32px));
          min-width: 44px;
          height: 40px;
          border: 0;
          border-radius: 999px;
          padding: 0 15px;
          overflow: hidden;
          background: var(--iai-accent-strong);
          color: #fff;
          box-shadow: 0 12px 26px var(--iai-accent-shadow, rgba(71, 43, 28, 0.18));
          cursor: grab;
          pointer-events: auto;
          font: 750 13px/1 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
          white-space: nowrap;
          transform-origin: right center;
          transition:
            width 300ms cubic-bezier(.2, .8, .2, 1),
            min-width 300ms cubic-bezier(.2, .8, .2, 1),
            height 300ms cubic-bezier(.2, .8, .2, 1),
            padding 300ms cubic-bezier(.2, .8, .2, 1),
            border-radius 300ms cubic-bezier(.2, .8, .2, 1),
            transform 300ms cubic-bezier(.2, .8, .2, 1),
            opacity 180ms ease,
            box-shadow 300ms ease;
        }
        #annotation-basket:hover {
          box-shadow: 0 15px 34px rgba(15, 23, 42, 0.28), 0 3px 9px rgba(var(--iai-accent-rgb), 0.26);
          transform: translateY(-1px);
        }
        .annotation-basket-count,
        .annotation-basket-label,
        .annotation-basket-check {
          display: inline-block;
          flex: 0 0 auto;
        }
        .annotation-basket-label {
          max-width: 250px;
          margin-left: 4px;
          overflow: hidden;
          opacity: 1;
          transform: translateX(0);
          transition: max-width 180ms ease, margin-left 180ms ease, opacity 130ms ease, transform 180ms ease;
        }
        .annotation-basket-check {
          margin-left: 7px;
          color: #fff;
          font-size: 14px;
        }
        #annotation-basket.compacting { animation: annotation-basket-pre-collapse 200ms ease both; }
        #annotation-basket.compacting .annotation-basket-label,
        #annotation-basket.compact .annotation-basket-label {
          max-width: 0;
          margin-left: 0;
          opacity: 0;
          transform: translateX(8px);
        }
        #annotation-basket.compact {
          width: 40px;
          min-width: 40px;
          height: 40px;
          padding: 0;
          border-radius: 50%;
          font-size: 14px;
          animation: annotation-basket-settle 300ms cubic-bezier(.2, .8, .2, 1);
        }
        #annotation-basket.copied {
          padding-inline: 15px;
        }
        #annotation-basket.copied .annotation-basket-label {
          margin-left: 0;
        }
        #annotation-basket.dragging { cursor: grabbing; transform: scale(0.96); opacity: 0.72; }
        #annotation-basket:focus-visible { outline: 3px solid rgba(var(--iai-accent-rgb), 0.32); outline-offset: 3px; }
        @keyframes annotation-basket-pre-collapse {
          0% { transform: scale(1); }
          55% { transform: scale(1.025); }
          100% { transform: scale(0.985); }
        }
        @keyframes annotation-basket-settle {
          0% { transform: scale(0.96); }
          70% { transform: scale(1.045); }
          100% { transform: scale(1); }
        }
        #editor-drop-target {
          inset: auto;
          z-index: 3;
          display: flex;
          align-items: flex-end;
          justify-content: center;
          border: 3px solid var(--iai-accent);
          border-radius: 12px;
          background: rgba(var(--iai-accent-rgb), 0.08);
          box-shadow: 0 0 0 5px rgba(var(--iai-accent-rgb), 0.12);
        }
        #editor-drop-target span {
          margin: 0 0 8px;
          border-radius: 999px;
          padding: 6px 10px;
          background: var(--iai-accent-strong);
          color: white;
          font: 700 12px/1.2 ui-sans-serif, system-ui, sans-serif;
        }
        .annotation-list { display: grid; gap: 12px; }
        .annotation-card { position: relative; border: 1px solid var(--iai-line); border-radius: 12px; padding: 14px 42px 14px 14px; background: rgba(255,255,255,.72); }
        .annotation-delete { position: absolute; top: 8px; right: 8px; width: 28px; height: 28px; border: 0; border-radius: 50%; background: transparent; color: var(--iai-muted); font: 400 20px/1 ui-serif, Georgia, serif; cursor: pointer; }
        .annotation-delete:hover { background: rgba(var(--iai-accent-rgb),.08); color: var(--iai-accent-strong); }
        .annotation-delete:focus-visible { outline: 2px solid rgba(var(--iai-accent-rgb),.32); outline-offset: 1px; }
        .annotation-quote { margin: 0 0 11px; border-left: 2px solid rgba(var(--iai-accent-rgb),.28); padding-left: 10px; color: #9a9489; font: 13px/1.65 ui-serif, Georgia, "Songti SC", serif; white-space: pre-wrap; }
        .annotation-quote strong { color: var(--iai-accent-strong); font-weight: 750; }
        .annotation-location-note { display: block; margin-top: 5px; color: #a34f3d; font: 600 11px/1.4 ui-sans-serif, system-ui, sans-serif; }
        .annotation-note-button { display: block; width: 100%; margin: 0; border: 0; border-radius: 8px; padding: 7px 8px; background: transparent; color: var(--iai-ink); text-align: left; font: 600 14px/1.55 ui-sans-serif, system-ui, sans-serif; white-space: pre-wrap; cursor: text; }
        .annotation-note-button:hover { background: rgba(var(--iai-accent-rgb),.06); }
        .annotation-note-button:focus-visible { outline: 2px solid rgba(var(--iai-accent-rgb),.3); outline-offset: 1px; }
        .annotation-edit-area { width: 100%; min-height: 72px; margin: 0; border: 1px solid rgba(var(--iai-accent-rgb),.36); border-radius: 8px; padding: 8px; color: var(--iai-ink); background: rgba(255,255,255,.88); font: 600 14px/1.55 ui-sans-serif, system-ui, sans-serif; resize: vertical; }
        .annotation-footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
        .annotation-panel .term-title {
          display: inline-flex;
          width: fit-content;
          max-width: min(430px, calc(100vw - 112px));
          min-height: 30px;
          align-items: center;
          border-radius: 999px;
          padding: 6px 11px;
          background: var(--iai-accent-strong);
          color: #fff;
          font-size: 14px;
          font-weight: 750;
        }
        .annotation-panel .annotation-footer .button.primary {
          flex: none;
          align-self: center;
          height: 36px;
          min-height: 36px;
          border: 0;
          border-radius: 999px;
          padding: 0 16px;
          line-height: 36px;
          white-space: nowrap;
          background: var(--iai-accent-strong);
          box-shadow: 0 7px 18px rgba(var(--iai-accent-rgb), 0.2);
        }
        .annotation-panel .annotation-footer .button.primary:hover,
        .annotation-panel .annotation-footer .button.primary:focus-visible {
          box-shadow: 0 9px 22px rgba(var(--iai-accent-rgb), 0.27);
        }
        .annotation-action { color: var(--iai-accent-strong); border-color: rgba(var(--iai-accent-rgb), .32); }
        .annotation-drawer {
          top: 16px !important;
          right: 16px !important;
          bottom: 16px !important;
          left: auto !important;
          width: min(408px, calc(100vw - 32px)) !important;
          min-width: 0 !important;
          height: auto !important;
          min-height: 0;
          max-height: none;
          border-radius: 18px;
        }
        .annotation-drawer .surface-header { cursor: default; }
        .annotation-drawer .resize-handle { display: none; }
        @media (max-width: 520px) {
          .surface { width: calc(100vw - 18px); }
          .interaction-stack { width: calc(100vw - 18px); min-width: 0; }
          .annotation-drawer {
            top: 12px !important;
            right: 12px !important;
            bottom: 12px !important;
            width: calc(100vw - 24px) !important;
          }
          .term-title { max-width: calc(100vw - 120px); font-size: 16px; }
          .surface-body { padding: 10px; }
          .input-row { grid-template-columns: minmax(0, 1fr) 44px 44px; }
          .input-row.send-only { grid-template-columns: minmax(0, 1fr) 44px; }
        }
        @media (prefers-reduced-motion: reduce) {
          #annotation-basket,
          .annotation-basket-label {
            animation: none !important;
            transition-duration: 1ms !important;
          }
          #annotation-basket.compacting { transform: none; }
          .round-action,
          .response-card,
          .response-close,
          .response-favourite,
          .interaction-stack.morph-reveal > * { transition-duration: 1ms !important; animation-duration: 1ms !important; }
        }
      </style>
      <button id="bubble" class="hidden" type="button" title="${escapeHtml(bubbleActionLabel())}" aria-label="${escapeHtml(bubbleActionLabel())}"></button>
      <div id="history-hint-line" class="hidden"></div>
      <button id="history-hint" class="hidden" type="button" data-action="open-hover-memory" title="${escapeHtml(t("content.historyHintTitle", currentLanguage()))}" aria-label="${escapeHtml(t("content.historyHintTitle", currentLanguage()))}"></button>
      <div id="annotation-highlight-layer" aria-hidden="true"></div>
      <div id="editor-drop-target" class="hidden" aria-hidden="true"><span></span></div>
      <button id="annotation-basket" class="hidden" draggable="true" type="button" data-action="open-annotation-basket" aria-live="polite"></button>
      <div id="interaction-layer" aria-live="off"></div>
      <div id="morph-ghost" class="hidden" aria-hidden="true"></div>
      <section id="panel" class="surface hidden" role="dialog" aria-modal="false" aria-label="${escapeHtml(t("app.dialogLabel", currentLanguage()))}"></section>
      <div id="toast" class="hidden"></div>
    `;

    bubble = shadow.getElementById("bubble");
    panel = shadow.getElementById("panel");
    panelLayer = shadow.getElementById("interaction-layer");
    interactionStack = null;
    answerSurface = null;
    composerSurface = null;
    threadHeader = null;
    quoteChip = null;
    collapsedThreadClose = null;
    inputRow = null;
    annotationActionSurface = null;
    sendActionSurface = null;
    composerError = null;
    toast = shadow.getElementById("toast");
    historyHint = shadow.getElementById("history-hint");
    historyHintLine = shadow.getElementById("history-hint-line");
    annotationBasket = shadow.getElementById("annotation-basket");
    morphGhost = shadow.getElementById("morph-ghost");
    annotationHighlightLayer = shadow.getElementById("annotation-highlight-layer");
    editorDropTarget = shadow.getElementById("editor-drop-target");
    fullUiReady = true;
    if (bubbleState) {
      bubble.classList.toggle("hidden", bubbleState.hidden);
      bubble.style.left = bubbleState.left;
      bubble.style.top = bubbleState.top;
      bubble.title = bubbleState.title;
      bubble.setAttribute("aria-label", bubbleState.label || "");
    }
    bindFullUiEvents();
    applyThemeVars();
    updateLocalizedShellLabels();
  }

  function createInteractionPanel(state) {
    ensureFullUi();
    const id = createId("panel");
    const template = document.createElement("template");
    template.innerHTML = UI.interactionShell(t("app.dialogLabel", currentLanguage()), { instanceId: id });
    const root = template.content.firstElementChild;
    panelLayer.appendChild(root);
    const instance = {
      id,
      state: { ...state, instanceId: id },
      root,
      stream: null,
      threadHeader: root.querySelector('[data-part="thread-header"]'),
      quoteChip: root.querySelector('[data-part="quote-chip"]'),
      collapsedThreadClose: root.querySelector('[data-part="collapsed-thread-close"]'),
      inputRow: root.querySelector('[data-part="input-row"]'),
      composerSurface: root.querySelector('[data-part="composer-surface"]'),
      annotationActionSurface: root.querySelector('[data-part="annotation-action-surface"]'),
      sendActionSurface: root.querySelector('[data-part="send-action-surface"]'),
      composerError: root.querySelector('[data-part="composer-error"]'),
      answerSurface: root.querySelector('[data-part="answer-surface"]')
    };
    interactionPanels.set(id, instance);
    activateInteractionPanel(instance);
    return instance;
  }

  function getInteractionPanel(value = activePanelId) {
    if (!value) return null;
    return typeof value === "string" ? interactionPanels.get(value) || null : value;
  }

  function activateInteractionPanel(value, { raise = true } = {}) {
    const instance = getInteractionPanel(value);
    if (!instance) return null;
    activePanelId = instance.id;
    interactionStack = instance.root;
    panelState = instance.state;
    activePort = instance.stream;
    answerSurface = instance.answerSurface;
    composerSurface = instance.composerSurface;
    threadHeader = instance.threadHeader;
    quoteChip = instance.quoteChip;
    collapsedThreadClose = instance.collapsedThreadClose;
    inputRow = instance.inputRow;
    annotationActionSurface = instance.annotationActionSurface;
    sendActionSurface = instance.sendActionSurface;
    composerError = instance.composerError;
    if (raise) {
      instance.root.style.zIndex = String(++panelZIndex);
    }
    return instance;
  }

  function interactionPanelForElement(element) {
    const root = element?.closest?.(".interaction-stack[data-instance-id]");
    return root ? getInteractionPanel(root.dataset.instanceId) : null;
  }

  function visibleInteractionPanels(exceptId = "") {
    return Array.from(interactionPanels.values()).filter((instance) =>
      instance.id !== exceptId && instance.root.isConnected && !instance.root.classList.contains("hidden")
    );
  }

  function closeInteractionPanel(value = activePanelId) {
    const instance = getInteractionPanel(value);
    if (!instance) return;
    if (instance.root.classList.contains("morph-pending")) cancelMorph();
    try {
      instance.stream?.cancel?.();
    } catch (_) {
      // A completed stream can already have been cancelled.
    }
    interactionPanels.delete(instance.id);
    instance.root.remove();
    if (activePanelId === instance.id) {
      const next = Array.from(interactionPanels.values()).sort((left, right) =>
        Number(right.root.style.zIndex || 0) - Number(left.root.style.zIndex || 0)
      )[0] || null;
      if (next) {
        activateInteractionPanel(next, { raise: false });
      } else {
        activePanelId = "";
        interactionStack = null;
        panelState = null;
        activePort = null;
        answerSurface = null;
        composerSurface = null;
        threadHeader = null;
        quoteChip = null;
        collapsedThreadClose = null;
        inputRow = null;
        annotationActionSurface = null;
        sendActionSurface = null;
        composerError = null;
      }
    }
  }

  function closeTopInteractionPanel() {
    const top = Array.from(interactionPanels.values()).sort((left, right) =>
      Number(right.root.style.zIndex || 0) - Number(left.root.style.zIndex || 0)
    )[0];
    if (top) closeInteractionPanel(top);
  }

  function bindEvents() {
    document.addEventListener("mouseup", () => window.setTimeout(handleSelection, 24), true);
    document.addEventListener("keyup", (event) => {
      if (["Shift", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        window.setTimeout(handleSelection, 24);
      }
    }, true);
    ["keydown", "keyup", "keypress", "beforeinput", "input", "compositionstart", "compositionupdate", "compositionend"].forEach((type) => {
      host.addEventListener(type, stopInlineAiInputLeak);
    });
    document.addEventListener("click", handleDocumentClick, true);
    document.addEventListener("keydown", handleDocumentKeydown, true);
    document.addEventListener("mouseup", handleDragEnd, true);
    window.addEventListener("popstate", checkAnnotationPageChange);
    window.addEventListener("hashchange", checkAnnotationPageChange);
    window.addEventListener("focus", checkAnnotationPageChange);
    document.addEventListener("visibilitychange", checkAnnotationPageChange);
    window.setInterval(() => {
      if (!document.hidden && hostPageIdentity() !== lastKnownHref) checkAnnotationPageChange();
    }, 1000);
    bindBubbleEvents();
    platform.storage.onChanged(handleStorageChange);
    syncHoverListener();
    platform.messaging.onMessage((message) => {
      if (message?.type === MESSAGE_TYPES.showReady) {
        showToast(readyToastLabel());
      } else if (message?.type === MESSAGE_TYPES.openMemory) {
        const memory = memories[message.memoryId];
        if (memory) {
          openMemoryList([memory], {
            left: Math.max(24, window.innerWidth - 560),
            right: Math.max(24, window.innerWidth - 24),
            top: 96,
            bottom: 128,
            width: 520,
            height: 32
          });
        }
      }
    });
  }

  function bindFullUiEvents() {
    bindBubbleEvents();
    shadow.addEventListener("click", handleShadowClick);
    shadow.addEventListener("keydown", handleShadowKeydown);
    shadow.addEventListener("input", handleShadowInput);
    shadow.addEventListener("mousedown", handleDragStart);
    shadow.addEventListener("mouseup", updateSelectionActions);
    shadow.addEventListener("keyup", updateSelectionActions);
    shadow.addEventListener("focusout", handleShadowFocusOut);
    annotationBasket.addEventListener("dragstart", handleAnnotationBasketDragStart);
    annotationBasket.addEventListener("dragend", endAnnotationDrag);
  }

  function bindBubbleEvents() {
    bubble.addEventListener("pointerdown", handleBubblePointerDown);
    bubble.addEventListener("pointerup", handleBubblePointerUp);
    bubble.addEventListener("pointerleave", cancelBubblePress);
    bubble.addEventListener("pointercancel", cancelBubblePress);
  }

  function stopInlineAiInputLeak(event) {
    if (!isInlineAiComposedEvent(event)) {
      return;
    }
    event.stopPropagation();
  }

  function isInlineAiComposedEvent(event) {
    const path = event.composedPath?.() || [];
    return path.includes(host) || path.includes(shadow);
  }

  function handleStorageChange(changes, areaName) {
    if (areaName !== "local") {
      return;
    }

    if (changes[STORAGE_KEYS.settings]) {
      settings = mergeSettings(changes[STORAGE_KEYS.settings].newValue);
      applyThemeVars();
      updateLocalizedShellLabels();
      injectMemoryStyle();
    }

    if (changes[STORAGE_KEYS.memories]) {
      memories = normalizeMemoryCards(changes[STORAGE_KEYS.memories].newValue || {});
    }
    if (changes[STORAGE_KEYS.settings] || changes[STORAGE_KEYS.memories]) {
      rebuildMemoryIndex();
      syncHoverListener();
    }
    if (changes[STORAGE_KEYS.annotationBatches]) {
      annotationBatches = changes[STORAGE_KEYS.annotationBatches].newValue || {};
    }
    if (changes[STORAGE_KEYS.activeAnnotationBatches]) {
      activeAnnotationBatches = changes[STORAGE_KEYS.activeAnnotationBatches].newValue || {};
    }
    if (changes[STORAGE_KEYS.annotationBatches] || changes[STORAGE_KEYS.activeAnnotationBatches]) {
      const localWrite = lastLocalAnnotationWrite;
      const isOwnActiveWrite = Boolean(
        localWrite &&
        annotationBatches[localWrite.id]?.updatedAt === localWrite.updatedAt &&
        activeAnnotationBatches[localWrite.pageKey] === localWrite.id
      );
      if (isOwnActiveWrite) {
        lastLocalAnnotationWrite = null;
      } else {
        scheduleActiveAnnotationReload();
      }
    }
  }

  function handleSelection() {
    checkAnnotationPageChange();
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      hideBubble();
      return;
    }

    const range = selection.getRangeAt(0);
    if (isInsideInlineAi(range.commonAncestorContainer) || isInsideEditable(range.commonAncestorContainer)) {
      hideBubble();
      return;
    }

    const term = normalizeVisibleText(selection.toString());
    if (!isSelectableTerm(term)) {
      hideBubble();
      return;
    }

    const rect = lastUsableRect(range);
    if (!rect) {
      hideBubble();
      return;
    }

    selectionState = {
      term,
      termKey: termKeyFor(term),
      rect: rectToObject(rect),
      range: range.cloneRange(),
      context: extractSelectionContext(range, term),
      annotationContext: extractSelectionContext(range, term, true),
      sourceUrl: currentPageUrl(),
      pageTitle: hostPageTitle(),
      siteHost: hostSiteHost(),
      memories: applicableMemories().filter((memory) => memory.termKey === termKeyFor(term))
    };

    const hostMeta = platform.context?.resolveSelection?.(selectionState);
    if (hostMeta === null) {
      hideBubble();
      return;
    }
    if (hostMeta) {
      selectionState = { ...selectionState, ...hostMeta };
    }

    bubble.classList.remove("hidden");
    bubble.title = bubbleActionLabel();
    bubble.setAttribute("aria-label", bubble.title);
    positionElement(bubble, selectionState.rect, { mode: "bubble" });
  }

  function handleDocumentClick(event) {
    const target = event.target;
    const memoryMark = target?.closest ? target.closest(MEMORY_SELECTOR) : null;

    if (!memoryMark) {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) {
        const hit = annotationRectCache.find((entry) => entry.rects.some((rect) =>
          event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom
        ));
        if (hit) {
          event.preventDefault();
          event.stopPropagation();
          openAnnotationPanel(hit.annotationId);
          return;
        }
      }
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    openMemoryFromMark(memoryMark);
  }

  function handleDocumentKeydown(event) {
    if (event.key === "Escape") {
      const path = event.composedPath?.() || [];
      const focusedRoot = path.find((node) => node?.classList?.contains?.("interaction-stack"));
      if (panel && path.includes(panel)) {
        closeAnnotationPanel();
      } else if (focusedRoot) {
        closeInteractionPanel(focusedRoot.dataset.instanceId);
      } else if (interactionPanels.size) {
        closeTopInteractionPanel();
      } else if (panel && !panel.classList.contains("hidden")) {
        closeAnnotationPanel();
      }
      hideBubble();
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if ((event.key === "Enter" || event.key === " ") && event.target?.closest?.(MEMORY_SELECTOR)) {
      event.preventDefault();
      event.stopPropagation();
      openMemoryFromMark(event.target.closest(MEMORY_SELECTOR));
    }
  }

  function handleShadowClick(event) {
    const instance = interactionPanelForElement(event.target);
    if (instance) {
      activateInteractionPanel(instance);
    }
    const button = event.target?.closest?.("[data-action]");
    const action = button?.dataset.action;

    if (!action) {
      const header = event.target?.closest?.(".surface-header");
      if (header && !event.target?.closest?.("button,select")) {
        if (header.closest(".annotation-drawer")) {
          return;
        }
        if (suppressPanelHeaderClick) {
          suppressPanelHeaderClick = false;
          return;
        }
        toggleSurfaceCollapse(header.closest(".surface"));
      }
      return;
    }

    if (action === "close") {
      if (instance) closeInteractionPanel(instance);
      else closePanel();
    } else if (action === "send-new") {
      sendQuestion({ followup: false, instance });
    } else if (action === "send-followup") {
      sendQuestion({ followup: true, instance });
    } else if (action === "toggle-answer-collapse") {
      if (suppressPanelHeaderClick) {
        suppressPanelHeaderClick = false;
        return;
      }
      if (globalThis.__LOOK_HERE_DSH_CLICK_DEBUG__) {
        console.debug("[喏这里] capsule click", {
          streaming: Boolean(panelState?.streaming),
          collapsed: Boolean(panelState?.collapsed),
          chipDisabled: Boolean(quoteChip?.disabled),
          answerSurfaceHidden: Boolean(answerSurface?.classList.contains("hidden")),
          shadowSelectionCollapsed: !shadow.getSelection?.() || shadow.getSelection().isCollapsed,
          documentSelectionCollapsed: !document.getSelection() || document.getSelection().isCollapsed
        });
      }
      const selection = shadow.getSelection?.();
      if ((!selection || selection.isCollapsed) && !panelState?.streaming) {
        toggleInteractionCollapse(instance);
      }
    } else if (action === "show-followup") {
      selectCardFromButton(button);
      renderFollowupPanel(instance);
    } else if (action === "save-answer") {
      saveCurrentAnswer({ kind: "full", messageId: button.dataset.messageId, instance });
    } else if (action === "unsave-answer") {
      unsaveAnswer(button.dataset.memoryId, button.dataset.cardId, instance);
    } else if (action === "save-excerpt") {
      saveCurrentAnswer({ kind: "excerpt", messageId: button.dataset.messageId, instance });
    } else if (action === "retry-request") {
      retryLastRequest(instance);
    } else if (action === "delete-card") {
      selectCardFromButton(button);
      deleteMemoryCard(button.dataset.memoryId, button.dataset.cardId, instance);
    } else if (action === "open-hover-memory") {
      openHoverMemory();
    } else if (action === "save-annotation") {
      saveAnnotationFromPanel();
    } else if (action === "open-annotation-basket") {
      if (!annotationInteraction?.dragged) openAnnotationPanel();
    } else if (action === "edit-annotation") {
      renderAnnotationPanel(button.dataset.annotationId);
    } else if (action === "delete-annotation") {
      deleteAnnotation(button.dataset.annotationId);
    } else if (action === "copy-annotation-batch") {
      copyAnnotationBatchManually();
    } else if (action === "close-annotation-panel") {
      closeAnnotationPanel();
    }
  }

  function handleShadowKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      if (event.target?.closest?.("#panel")) closeAnnotationPanel();
      else if (interactionPanels.size) closeTopInteractionPanel();
      else closeAnnotationPanel();
      return;
    }

    if (event.key === "Enter" && event.target?.matches?.(".annotation-edit-area")) {
      if (event.metaKey || event.ctrlKey) {
        event.preventDefault();
        saveAnnotationEdit(event.target.dataset.annotationEdit, { rerender: true });
      }
      return;
    }

    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229 && event.target?.matches?.("textarea")) {
      event.preventDefault();
      const instance = interactionPanelForElement(event.target);
      sendQuestion({ followup: Boolean(instance?.state.currentCard), instance });
    }
  }

  function handleShadowFocusOut(event) {
    const editor = event.target?.matches?.(".annotation-edit-area") ? event.target : null;
    if (editor && annotationPanelState.editingAnnotationId === editor.dataset.annotationEdit) {
      saveAnnotationEdit(editor.dataset.annotationEdit, { rerender: false });
    }
  }

  function handleShadowInput(event) {
    if (event.target?.matches?.("textarea")) {
      autoGrowTextarea(event.target);
    }
  }

  function handleDragStart(event) {
    const panelInstance = interactionPanelForElement(event.target);
    if (panelInstance) activateInteractionPanel(panelInstance);
    const resizeHandle = event.target?.closest?.(".resize-handle");
    if (resizeHandle) {
      const surface = resizeHandle.closest(".surface, .answer-surface");
      const motionTarget = surface.closest(".interaction-stack") || surface;
      const rect = motionTarget.getBoundingClientRect();
      const heightRect = surface.getBoundingClientRect();
      resizeState = {
        surface: motionTarget,
        heightTarget: motionTarget === interactionStack ? answerSurface : motionTarget,
        corner: resizeHandle.dataset.resize,
        startX: event.clientX,
        startY: event.clientY,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: heightRect.height
      };
      bindDragMove();
      event.preventDefault();
      return;
    }

    const header = event.target?.closest?.(".surface-header, .quote-chip");
    if (!header || (event.target?.closest?.("button,select") && !event.target?.closest?.(".quote-chip"))) {
      return;
    }

    const surface = header.closest(".surface") || interactionStack;
    if (surface?.classList.contains("annotation-drawer")) {
      return;
    }
    const motionTarget = surface.closest(".interaction-stack") || surface;
    const rect = motionTarget.getBoundingClientRect();
    dragState = {
      surface: motionTarget,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      moved: false
    };
    bindDragMove();
    event.preventDefault();
  }

  function handleDragMove(event) {
    if (resizeState) {
      hideHistoryHint();
      resizeSurface(event);
      return;
    }

    if (!dragState) return;

    hideHistoryHint();
    const deltaX = event.clientX - dragState.startX;
    const deltaY = event.clientY - dragState.startY;
    if (Math.hypot(deltaX, deltaY) > 3) {
      dragState.moved = true;
    }
    const rect = dragState.surface.getBoundingClientRect();
    const left = clamp(dragState.left + deltaX, 8, window.innerWidth - rect.width - 8);
    const top = clamp(dragState.top + deltaY, 8, window.innerHeight - rect.height - 8);
    dragState.surface.style.left = `${left}px`;
    dragState.surface.style.top = `${top}px`;
  }

  function handleDragEnd() {
    const moved = Boolean(dragState?.moved);
    dragState = null;
    resizeState = null;
    unbindDragMove();
    if (moved) {
      suppressPanelHeaderClick = true;
      window.setTimeout(() => {
        suppressPanelHeaderClick = false;
      }, 0);
    }
  }

  function resizeSurface(event) {
    const state = resizeState;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    let left = state.left;
    let top = state.top;
    let width = state.width;
    let height = state.height;

    if (state.corner.includes("e")) {
      width = state.width + dx;
    }
    if (state.corner.includes("s")) {
      height = state.height + dy;
    }
    if (state.corner.includes("w")) {
      width = state.width - dx;
      left = state.left + dx;
    }
    if (state.corner.includes("n")) {
      height = state.height - dy;
      top = state.top + dy;
    }

    width = clamp(width, 300, window.innerWidth - 16);
    height = clamp(height, 120, window.innerHeight - 16);
    left = clamp(left, 8, window.innerWidth - width - 8);
    top = clamp(top, 8, window.innerHeight - height - 8);

    state.surface.style.left = `${left}px`;
    state.surface.style.top = `${top}px`;
    state.surface.style.width = `${width}px`;
    state.heightTarget.style.height = `${height}px`;
  }

  function handleBubblePointerDown(event) {
    if (event.button && event.button !== 0) {
      return;
    }

    window.clearTimeout(handleBubblePointerDown.timer);
    bubblePressState = {
      pointerId: event.pointerId,
      longPressHandled: false
    };
    try {
      bubble.setPointerCapture?.(event.pointerId);
    } catch (_) {
      // Synthetic pointer events and a few embedded browsers do not establish capture.
    }

    const rect = bubble.getBoundingClientRect();
    bubble.classList.add("press-hold");

    handleBubblePointerDown.timer = window.setTimeout(() => {
      if (!bubblePressState || bubblePressState.pointerId !== event.pointerId) {
        return;
      }
      bubblePressState.longPressHandled = true;
      const promptAnchor = rectToObject(bubble.getBoundingClientRect());
      triggerBubbleAction(selectionActionForGesture(settings, "long"), promptAnchor);
    }, LONG_PRESS_MS);
  }

  function handleBubblePointerUp(event) {
    const state = bubblePressState;
    cancelBubblePress(event);

    if (!state || state.longPressHandled) {
      return;
    }

    triggerBubbleAction(selectionActionForGesture(settings, "short"), rectToObject(bubble.getBoundingClientRect()));
  }

  function cancelBubblePress(event) {
    window.clearTimeout(handleBubblePointerDown.timer);
    bubblePressState = null;
    bubble?.classList.remove("press-hold");
    if (event?.pointerId !== undefined) {
      try {
        bubble.releasePointerCapture?.(event.pointerId);
      } catch (_) {
        // Pointer capture may already be gone.
      }
    }
  }

  function explainSelectionFromDot() {
    if (!selectionState) {
      return;
    }

    const originRect = rectToObject(bubble.getBoundingClientRect());
    const instance = prepareTemporaryPanelState();
    hideBubble();
    panelState.pendingQueryKind = "default";
    panelState.pendingQuery = defaultQuestionFor(panelState.term);
    renderAnswerPanel({ loading: true });
    showPanel(selectionState.rect, instance);
    morphInteractionFrom(originRect, instance, "answer", () => {
      sendQuestion({ questionOverride: instance.state.pendingQuery, followup: false, queryKind: "default", instance });
    });
  }

  function triggerBubbleAction(action, anchorRect) {
    if (action === "compose") {
      openCustomQuestionPanel(anchorRect);
      return;
    }
    explainSelectionFromDot();
  }

  function openCustomQuestionPanel(anchorRect) {
    if (!selectionState) {
      return;
    }

    const originRect = rectToObject(bubble.getBoundingClientRect());
    const instance = prepareTemporaryPanelState();
    hideBubble();
    suppressOutsideCloseUntil = Date.now() + 350;
    renderQuestionPanel(instance, { focus: false });
    showPanel(anchorRect || selectionState.rect, instance);
    morphInteractionFrom(originRect, instance, "composer", () => focusQuestionSoon(instance));
  }

  function morphInteractionFrom(originRect, instance, kind, onComplete) {
    const target = kind === "composer" ? instance?.composerSurface : instance?.answerSurface;
    if (!instance?.root || !target) {
      onComplete?.();
      return;
    }

    instance.root.classList.add("morph-pending");
    window.requestAnimationFrame(() => {
      const targetRect = rectToObject(target.getBoundingClientRect());
      animateMorph(originRect, targetRect, kind, () => {
        instance.root.classList.remove("morph-pending");
        instance.root.classList.add("morph-reveal");
        window.setTimeout(() => instance.root.classList.remove("morph-reveal"), 160);
        onComplete?.();
      });
    });
  }

  function animateMorph(originRect, targetRect, kind, onComplete) {
    cancelMorph();
    if (!morphGhost || !originRect || !targetRect || prefersReducedMotion()) {
      onComplete?.();
      return;
    }

    const start = normalizeMorphRect(originRect);
    const end = normalizeMorphRect(targetRect);
    morphGhost.className = kind;
    morphGhost.classList.remove("hidden");
    applyMorphRect(start, kind === "drawer" ? "999px" : "50%");
    const animation = morphGhost.animate([
      morphFrame(start, kind === "drawer" ? "999px" : "50%", 1),
      morphFrame(end, morphRadiusFor(kind), 1)
    ], {
      duration: 260,
      easing: "cubic-bezier(.2, .8, .2, 1)",
      fill: "forwards"
    });
    morphAnimation = animation;
    animation.finished.catch(() => {}).then(() => {
      if (morphAnimation !== animation) return;
      morphGhost.classList.add("hidden");
      morphGhost.className = "hidden";
      animation.cancel();
      morphAnimation = null;
      onComplete?.();
    });
  }

  function cancelMorph() {
    if (morphAnimation) {
      morphAnimation.cancel();
      morphAnimation = null;
    }
    morphGhost?.getAnimations?.().forEach((animation) => animation.cancel());
    morphGhost?.classList.add("hidden");
  }

  function prefersReducedMotion() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  }

  function normalizeMorphRect(rect) {
    const width = Math.max(1, Number(rect?.width) || Number(rect?.right) - Number(rect?.left) || 1);
    const height = Math.max(1, Number(rect?.height) || Number(rect?.bottom) - Number(rect?.top) || 1);
    return {
      left: Number(rect?.left) || 0,
      top: Number(rect?.top) || 0,
      width,
      height
    };
  }

  function morphRadiusFor(kind) {
    if (kind === "drawer") return "18px";
    if (kind === "answer") return "26px";
    return "999px";
  }

  function morphFrame(rect, borderRadius, opacity) {
    return {
      left: `${Math.round(rect.left)}px`,
      top: `${Math.round(rect.top)}px`,
      width: `${Math.round(rect.width)}px`,
      height: `${Math.round(rect.height)}px`,
      borderRadius,
      opacity
    };
  }

  function applyMorphRect(rect, borderRadius) {
    if (!morphGhost) return;
    Object.assign(morphGhost.style, morphFrame(rect, borderRadius, 1));
  }

  function scheduleHistoryHint(event) {
    if (isInsideInlineAi(event.target)) {
      window.clearTimeout(hoverHintHideTimer);
      hoverThrottle.cancel();
      return;
    }

    const point = { x: event.clientX, y: event.clientY, target: event.target };
    hoverThrottle.push(point);
  }

  function handleHoverMove(event) {
    if (dragState || resizeState) return;
    scheduleHistoryHint(event);
  }

  function syncHoverListener() {
    const enabled = !settings.hideReminders && memoryIndex.hasCandidates;
    if (enabled && !hoverListenerBound) {
      document.addEventListener("mousemove", handleHoverMove, true);
      hoverListenerBound = true;
      return;
    }
    if (!enabled && hoverListenerBound) {
      document.removeEventListener("mousemove", handleHoverMove, true);
      hoverListenerBound = false;
      hoverThrottle.cancel();
      hideHistoryHint();
    }
  }

  function bindDragMove() {
    if (dragMoveBound) return;
    document.addEventListener("mousemove", handleDragMove, true);
    dragMoveBound = true;
  }

  function unbindDragMove() {
    if (!dragMoveBound) return;
    document.removeEventListener("mousemove", handleDragMove, true);
    dragMoveBound = false;
  }

  function updateHistoryHint(point) {
    if (settings.hideReminders || !point || !canShowHistoryHint() || isInsideEditable(point.target)) {
      hideHistoryHint();
      return;
    }

    if (hoverHintState && pointInHoverKeepArea(point.x, point.y)) {
      window.clearTimeout(hoverHintHideTimer);
      return;
    }

    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) {
      hideHistoryHint();
      return;
    }

    const range = rangeFromPoint(point.x, point.y);
    const textNode = range?.startContainer;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE || isInsideInlineAi(textNode) || isInsideEditable(textNode)) {
      hideHistoryHint();
      return;
    }

    const match = findMemoryAtTextOffset(textNode, range.startOffset);
    if (!match) {
      scheduleHideHistoryHint();
      return;
    }

    showHistoryHint(match);
  }

  function rangeFromPoint(x, y) {
    if (document.caretRangeFromPoint) {
      return document.caretRangeFromPoint(x, y);
    }
    const position = document.caretPositionFromPoint?.(x, y);
    if (!position?.offsetNode) {
      return null;
    }
    const range = document.createRange();
    range.setStart(position.offsetNode, position.offset);
    range.collapse(true);
    return range;
  }

  function findMemoryAtTextOffset(textNode, offset) {
    const text = textNode.nodeValue || "";
    if (!text.trim()) {
      return null;
    }

    const candidates = memoryIndex.candidates;
    if (!candidates.length) {
      return null;
    }

    const haystack = settings.caseSensitive ? text : text.toLowerCase();
    for (const group of candidates) {
      const needle = settings.caseSensitive ? group.term : group.term.toLowerCase();
      let index = haystack.indexOf(needle);
      while (index !== -1) {
        const end = index + group.term.length;
        if (offset >= index && offset <= end) {
          const range = document.createRange();
          range.setStart(textNode, index);
          range.setEnd(textNode, end);
          const rect = lastUsableRect(range);
          range.detach?.();
          if (rect) {
            return {
              term: group.term,
              termKey: group.termKey,
              memories: group.memories,
              rect: rectToObject(rect)
            };
          }
        }
        index = haystack.indexOf(needle, index + Math.max(1, needle.length));
      }
    }

    return null;
  }

  function showHistoryHint(match) {
    ensureFullUi();
    window.clearTimeout(hoverHintHideTimer);
    hoverHintState = match;
    const rect = match.rect;
    historyHintLine.classList.add("hidden");

    const count = historyRecordCount(match.memories);
    historyHint.innerHTML = `<span>${escapeHtml(t("content.savedRecordCount", { count }, currentLanguage()))}</span>`;
    historyHint.classList.remove("hidden");
    window.requestAnimationFrame(() => positionHistoryHint(rect));
  }

  function historyRecordCount(memoryList) {
    return memoryList.reduce((sum, memory) => sum + (memory.cards || []).length, 0);
  }

  function positionHistoryHint(anchorRect) {
    const hintRect = historyHint.getBoundingClientRect();
    const margin = 8;
    let left = anchorRect.right + margin;
    let top = anchorRect.top + (anchorRect.height - hintRect.height) / 2;

    if (left + hintRect.width > window.innerWidth - margin) {
      left = anchorRect.left - hintRect.width - margin;
    }
    if (left < margin) {
      left = anchorRect.left;
      top = anchorRect.bottom + margin;
    }
    if (top + hintRect.height > window.innerHeight - margin) {
      top = anchorRect.top - hintRect.height - margin;
    }

    historyHint.style.left = `${Math.round(clamp(left, margin, window.innerWidth - hintRect.width - margin))}px`;
    historyHint.style.top = `${Math.round(clamp(top, margin, window.innerHeight - hintRect.height - margin))}px`;
  }

  function pointInHoverKeepArea(x, y) {
    const rects = [
      hoverHintState?.rect,
      historyHint && !historyHint.classList.contains("hidden") ? rectToObject(historyHint.getBoundingClientRect()) : null
    ].filter(Boolean);

    return rects.some((rect) =>
      x >= rect.left - 18 &&
      x <= rect.right + 18 &&
      y >= rect.top - 18 &&
      y <= rect.bottom + 18
    );
  }

  function scheduleHideHistoryHint() {
    window.clearTimeout(hoverHintHideTimer);
    hoverHintHideTimer = window.setTimeout(hideHistoryHint, 650);
  }

  function hideHistoryHint() {
    window.clearTimeout(hoverHintTimer);
    window.clearTimeout(hoverHintHideTimer);
    hoverHintState = null;
    historyHint?.classList.add("hidden");
    historyHintLine?.classList.add("hidden");
  }

  function openHoverMemory() {
    if (!hoverHintState?.memories?.length) {
      return;
    }
    const { memories: memoryList, rect } = hoverHintState;
    hideHistoryHint();
    openMemoryList(memoryList, rect);
  }

  function prepareTemporaryPanelState() {
    return createInteractionPanel({
      mode: "temp",
      id: createId("tmp"),
      term: selectionState.term,
      termKey: selectionState.termKey,
      threadId: createId("thread"),
      highlightId: createId("hl"),
      sourceUrl: selectionState.sourceUrl,
      pageTitle: selectionState.pageTitle,
      siteHost: selectionState.siteHost,
      context: selectionState.context,
      cards: [],
      currentCard: null,
      savedMemoryId: "",
      collapsed: false,
      streaming: false,
      retry: null
    });
  }

  function renderQuestionPanel(instance = getInteractionPanel(), { focus = true } = {}) {
    if (!activateInteractionPanel(instance)) return;
    panelState.mode = "inputReady";
    showInteractionSurfaces({ answer: false, composer: true });
    renderComposerSurface({ followup: false, annotation: true });
    if (focus) focusQuestionSoon(instance);
  }

  function renderAnswerPanel({ loading = Boolean(panelState?.streaming), instance = getInteractionPanel() } = {}) {
    if (!activateInteractionPanel(instance, { raise: false })) return;
    panelState.mode = loading ? "answerLoading" : (hasSavedThreadMessage(panelState.currentCard) ? "savedThread" : "answerReady");
    showInteractionSurfaces({ answer: true, composer: true });
    answerSurface.className = answerSurfaceClass();
    answerSurface.innerHTML = `${renderThread(panelState.currentCard, { loading })}${resizeHandles()}`;
    renderComposerSurface({ followup: true, loading });
    updateSelectionActions();
    keepInteractionInViewport();
  }

  function renderFollowupPanel(instance = getInteractionPanel()) {
    if (!activateInteractionPanel(instance)) return;
    panelState.mode = "followupInput";
    showInteractionSurfaces({ answer: true, composer: true });
    answerSurface.className = answerSurfaceClass();
    answerSurface.innerHTML = `${renderThread(panelState.currentCard)}${resizeHandles()}`;
    renderComposerSurface({ followup: true });
    focusQuestionSoon();
  }

  function renderHistoryPanel(memoryList, anchorRect, existingInstance = null) {
    const cards = memoryList.flatMap((memory) =>
      (memory.cards || []).map((card) => ({ ...card, memory }))
    );
    const first = memoryList[0];
    const state = {
      mode: "historyThreadOpen",
      term: first?.term || "",
      termKey: first?.termKey || "",
      threadId: first?.threadId || createId("thread"),
      highlightId: first?.highlightId || createId("hl"),
      memories: memoryList,
      cards,
      currentCard: cards[0] || null,
      savedMemoryId: first?.id || "",
      collapsed: false,
      streaming: false
    };
    const instance = existingInstance ? activateInteractionPanel(existingInstance) : createInteractionPanel(state);
    if (existingInstance) {
      Object.assign(existingInstance.state, state);
      activateInteractionPanel(existingInstance);
    }

    showInteractionSurfaces({ answer: true, composer: false });
    answerSurface.className = answerSurfaceClass();
    answerSurface.innerHTML = `${renderMemoryCards(cards)}${resizeHandles()}`;
    showPanel(anchorRect, instance);
    return instance;
  }

  function showInteractionSurfaces(visible) {
    ensureFullUi();
    interactionStack?.classList.remove("hidden");
    interactionStack?.classList.toggle("answer-collapsed", Boolean(panelState?.collapsed));
    interactionStack?.setAttribute("aria-busy", String(Boolean(panelState?.streaming)));
    threadHeader?.classList.toggle("hidden", !(visible.answer || visible.composer));
    collapsedThreadClose?.classList.toggle("hidden", !panelState?.collapsed);
    inputRow?.classList.toggle("hidden", !visible.composer);
    composerSurface?.classList.remove("hidden");
    answerSurface?.classList.toggle("hidden", !visible.answer);
    updateQuoteChip();
    if (!visible.composer) {
      annotationActionSurface?.classList.add("hidden");
      sendActionSurface?.classList.add("hidden");
      composerError?.classList.add("hidden");
    }
  }

  function renderComposerSurface({ followup = false, annotation = false, loading = false } = {}) {
    const annotationLabel = t("content.saveAnnotation", currentLanguage());
    const sendLabel = t(followup ? "content.sendFollowup" : "content.sendQuestion", currentLanguage());
    inputRow.classList.toggle("send-only", !annotation);
    composerSurface.innerHTML = UI.composerMarkup({
      readOnly: loading,
      maxLength: LIMITS.maxAnnotationNoteLength,
      inputLabel: t(followup ? "content.followupAria" : "content.customQuestionAria", currentLanguage()),
      placeholder: t(followup ? "content.followupComposerPlaceholder" : "content.askPlaceholder", currentLanguage())
    });
    annotationActionSurface.dataset.action = "save-annotation";
    annotationActionSurface.title = annotationLabel;
    annotationActionSurface.setAttribute("aria-label", annotationLabel);
    annotationActionSurface.disabled = loading;
    annotationActionSurface.classList.toggle("hidden", !annotation);
    sendActionSurface.dataset.action = followup ? "send-followup" : "send-new";
    sendActionSurface.title = sendLabel;
    sendActionSurface.setAttribute("aria-label", sendLabel);
    sendActionSurface.disabled = loading;
    sendActionSurface.classList.remove("hidden");
    composerError.textContent = "";
    composerError.classList.add("hidden");
  }

  function updateQuoteChip() {
    if (!quoteChip) {
      return;
    }
    const quote = normalizeVisibleText(panelState?.term || selectionState?.term || "");
    const canToggle = Boolean(panelState && answerSurface && !answerSurface.classList.contains("hidden"));
    const isCollapsed = Boolean(panelState?.collapsed);
    const label = `${t("content.selectedText", currentLanguage())}: ${quote}`;
    const actionLabel = canToggle
      ? t(isCollapsed ? "content.expandThreadAbout" : "content.collapseThreadAbout", { term: quote }, currentLanguage())
      : label;
    const labelNode = quoteChip.querySelector(".quote-chip-label");
    if (labelNode) {
      labelNode.textContent = truncateTitle(quote, 72);
    }
    quoteChip.title = actionLabel;
    quoteChip.setAttribute("aria-label", actionLabel);
    quoteChip.setAttribute("aria-expanded", String(canToggle && !isCollapsed));
    quoteChip.disabled = !canToggle;
    if (collapsedThreadClose) {
      const closeLabel = t("content.close", currentLanguage());
      collapsedThreadClose.title = closeLabel;
      collapsedThreadClose.setAttribute("aria-label", closeLabel);
    }
  }

  function surfaceShell(term, _eyebrow, body, options = {}) {
    const closeAction = options.closeAction || "close";
    const closeButton = options.close === false
      ? ""
      : `<button class="icon-button" type="button" data-action="${escapeHtml(closeAction)}" title="${escapeHtml(t("content.close", currentLanguage()))}" aria-label="${escapeHtml(t("content.close", currentLanguage()))}">×</button>`;
    const title = normalizeVisibleText(term);

    return `
      <header class="surface-header">
        <div>
          <h2 class="term-title" title="${escapeHtml(title)}">${escapeHtml(truncateTitle(title))}</h2>
        </div>
        <div class="header-actions">
          ${closeButton}
        </div>
      </header>
      <div class="surface-body">${body}</div>
      ${options.resizable === false ? "" : resizeHandles()}
    `;
  }

  function renderMemoryCards(cards) {
    if (!cards.length) {
      return `<div class="notice">${escapeHtml(t("content.noSavedAnswers", currentLanguage()))}</div>`;
    }
    const messages = cards
      .flatMap((card) => threadMessages(card))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return renderResponseMessages(messages);
  }

  function renderThread(card, { loading = false } = {}) {
    const messages = card ? threadMessages(card) : [];
    if (loading) {
      messages.unshift({
        query: displayQuery({ query: panelState?.pendingQuery || "", queryKind: panelState?.pendingQueryKind || "default" }, panelState?.term || ""),
        response: "",
        createdAt: Number.MAX_SAFE_INTEGER,
        loading: true,
        saved: false
      });
    }
    return renderResponseMessages(messages);
  }

  function threadMessages(card) {
    if (!card) {
      return [];
    }
    if (card.memory) {
      return [savedMessageDescriptor(card, card.memory)];
    }
    const followups = card.followups || [];
    return [
      ...followups.map((item) => ({
        query: displayQuery(item, card.term || card.memory?.term),
        response: item.response || "",
        createdAt: item.createdAt || 0,
        messageId: item.id,
        parentMessageId: card.id,
        ...savedRecordForMessage(item.id)
      })),
      {
        query: displayQuery(card, card.term || card.memory?.term),
        response: card.response || "",
        createdAt: card.createdAt || 0,
        messageId: card.id,
        parentMessageId: "",
        ...savedRecordForMessage(card.id)
      }
    ].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function savedMessageDescriptor(card, memory) {
    return {
      query: displayQuery(card, memory?.term),
      response: card.response || "",
      createdAt: card.createdAt || 0,
      messageId: card.sourceMessageId || card.id,
      parentMessageId: card.parentMessageId || "",
      saved: true,
      memoryId: memory.id,
      cardId: card.id
    };
  }

  function savedRecordForMessage(messageId) {
    const sourceMessageId = String(messageId || "");
    if (!sourceMessageId) {
      return { saved: false, memoryId: "", cardId: "" };
    }
    for (const memory of Object.values(memories)) {
      const card = (memory.cards || []).find((item) => String(item.sourceMessageId || item.id) === sourceMessageId);
      if (card) {
        return { saved: true, memoryId: memory.id, cardId: card.id };
      }
    }
    return { saved: false, memoryId: "", cardId: "" };
  }

  function hasSavedThreadMessage(card) {
    if (!card) return false;
    if (card.memory) return true;
    return Boolean(savedRecordForMessage(card.id).saved || (card.followups || []).some((item) => savedRecordForMessage(item.id).saved));
  }

  function renderResponseMessages(messages) {
    return messages.map((item, index) => {
      const latest = index === 0;
      const showSave = !item.loading;
      const saveLabel = item.saved ? t("content.unsave", currentLanguage()) : t("content.save", currentLanguage());
      return UI.responseCardMarkup({
        query: item.query,
        responseHtml: renderMarkdown(item.response || ""),
        responseId: "",
        loading: item.loading,
        latest,
        showSave,
        saved: item.saved,
        saveDisabled: Boolean(panelState?.streaming),
        saveAction: "save-answer",
        savedAction: "unsave-answer",
        messageId: item.messageId,
        memoryId: item.memoryId,
        cardId: item.cardId,
        saveLabel,
        closeLabel: t("content.close", currentLanguage())
      });
    }).join("");
  }

  function displayQuery(item, term) {
    const query = typeof item === "string" ? item : item?.query;
    const normalized = normalizeVisibleText(query);
    if (item?.queryKind === "default" || isDefaultPromptQuestion(normalized, term)) {
      return t("content.defaultQueryTitle", currentLanguage());
    }
    if (!normalized || normalized === "节选回答" || normalized === "完整回答") {
      return t("content.explain", currentLanguage());
    }
    return normalized;
  }

  function resizeHandles() {
    return `
      <div class="resize-handle" data-resize="nw" aria-hidden="true"></div>
      <div class="resize-handle" data-resize="ne" aria-hidden="true"></div>
      <div class="resize-handle" data-resize="sw" aria-hidden="true"></div>
      <div class="resize-handle" data-resize="se" aria-hidden="true"></div>
    `;
  }

  async function sendQuestion({ questionOverride = "", followup = false, queryKind = "custom", instance = getInteractionPanel() } = {}) {
    if (!activateInteractionPanel(instance) || panelState.streaming) {
      return;
    }

    const state = panelState;
    const textarea = composerSurface.querySelector(".inlineai-question");
    const panelInstance = getInteractionPanel();

    const question = normalizeVisibleText(questionOverride || textarea?.value || "");
    if (!question) {
      showError(t("content.needQuestion", currentLanguage()), false, panelInstance);
      return;
    }

    panelState.pendingQuery = question;
    panelState.pendingQueryKind = queryKind;
    panelState.streaming = true;
    renderAnswerPanel({ loading: true, instance: panelInstance });
    const responseNode = ensureResponseNode(panelInstance);
    const previousResponse = threadToText(state.currentCard);
    let answer = "";
    const renderBatcher = P.createFrameBatcher({
      commit(text) {
        const surface = panelInstance.answerSurface;
        const shouldFollow = surface.scrollHeight - surface.scrollTop - surface.clientHeight < 48;
        responseNode.innerHTML = renderMarkdown(text);
        if (shouldFollow) surface.scrollTop = surface.scrollHeight;
      }
    });

    state.retry = { questionOverride: question, followup, queryKind };
    clearError(panelInstance);
    responseNode.classList.remove("hidden");
    responseNode.innerHTML = "";
    try {
      await streamApi(panelInstance, {
        messages: buildMessages(state.term, question, previousResponse, state.context, state.currentCard?.query),
        onChunk(chunk) {
          answer += chunk;
          renderBatcher.push(answer);
        }
      });
      renderBatcher.flush();

      if (followup && state.currentCard) {
        const followupEntry = { id: createId("follow"), query: question, queryKind: "custom", response: answer, createdAt: Date.now() };
        state.currentCard.followups = [...(state.currentCard.followups || []), followupEntry];
      } else {
        state.currentCard = {
          id: createId("card"),
          messageId: createId("msg"),
          query: question,
          queryKind,
          response: answer,
          kind: "full",
          createdAt: Date.now(),
          synced: false,
          followups: []
        };
        state.cards = [state.currentCard];
      }

      state.streaming = false;
      renderAnswerPanel({ instance: panelInstance });
      showToast(t("content.temporaryAnswer", currentLanguage()));
    } catch (error) {
      renderBatcher.flush();
      state.streaming = false;
      if (interactionPanels.has(panelInstance.id)) {
        renderAnswerPanel({ instance: panelInstance });
        showError(humanizeContentError(error), true, panelInstance);
      }
    } finally {
      state.streaming = false;
    }
  }

  async function saveCurrentAnswer({ kind, messageId, instance = getInteractionPanel() }) {
    if (!activateInteractionPanel(instance) || !panelState?.currentCard) {
      showError(t("content.noAnswerToSave", currentLanguage()), false, instance);
      return;
    }

    const message = findThreadMessage(panelState.currentCard, messageId);
    if (!message) {
      showError(t("content.noAnswerToSave", currentLanguage()), false, instance);
      return;
    }
    if (savedRecordForMessage(message.id).saved) {
      return;
    }
    const excerpt = kind === "excerpt" ? getSelectedResponseExcerpt(message.id) : "";
    if (kind === "excerpt" && !excerpt) {
      showError(t("content.selectAnswerFirst", currentLanguage()), false, instance);
      return;
    }

    const scope = settings.defaultSaveScope || "all";
    const now = Date.now();
    const memory = findOrCreateMemory(scope, now);
    const card = {
      id: createId("card"),
      sourceMessageId: message.id,
      threadId: panelState.threadId || panelState.currentCard.threadId || panelState.currentCard.id,
      parentMessageId: message.parentMessageId || "",
      query: message.query,
      queryKind: message.queryKind || "custom",
      response: kind === "excerpt" ? excerpt : message.response,
      kind: kind === "excerpt" ? "excerpt" : "full",
      createdAt: message.createdAt || now,
      savedAt: now,
      synced: true
    };

    memory.cards = [...(memory.cards || []), card];
    memory.updatedAt = now;
    memories = { ...memories, [memory.id]: memory };

    await platform.storage.set({ [STORAGE_KEYS.memories]: memories });
    renderAnswerPanel({ instance });
    showToast(kind === "excerpt" ? t("content.excerptSaved", currentLanguage()) : t("content.savedToHistory", currentLanguage()));
  }

  function findThreadMessage(card, messageId) {
    if (!card) return null;
    const targetId = String(messageId || card.id);
    if (String(card.id) === targetId || String(card.sourceMessageId || "") === targetId) {
      return {
        id: card.sourceMessageId || card.id,
        parentMessageId: card.parentMessageId || "",
        query: card.query || "",
        queryKind: card.queryKind || "custom",
        response: card.response || "",
        createdAt: card.createdAt || 0
      };
    }
    const followup = (card.followups || []).find((item) => String(item.id) === targetId);
    return followup ? {
      id: followup.id,
      parentMessageId: card.id,
      query: followup.query || "",
      queryKind: followup.queryKind || "custom",
      response: followup.response || "",
      createdAt: followup.createdAt || 0
    } : null;
  }

  async function unsaveAnswer(memoryId, cardId, instance = getInteractionPanel()) {
    if (instance) activateInteractionPanel(instance);
    const memory = memories[memoryId];
    if (!memory || !cardId) {
      return;
    }
    const wasHistoryPanel = panelState?.mode === "historyThreadOpen";
    const historyAnchor = interactionStack ? rectToObject(interactionStack.getBoundingClientRect()) : null;

    const cards = (memory.cards || []).filter((card) => card.id !== cardId);
    if (cards.length) {
      memories = { ...memories, [memoryId]: { ...memory, cards, updatedAt: Date.now() } };
    } else {
      const next = { ...memories };
      delete next[memoryId];
      memories = next;
      removeLocalMarksForMemory(memoryId);
    }

    await platform.storage.set({ [STORAGE_KEYS.memories]: memories });
    if (wasHistoryPanel) {
      const remainingMemories = (panelState?.memories || [])
        .map((item) => memories[item.id])
        .filter(Boolean);
      if (remainingMemories.length) {
      renderHistoryPanel(remainingMemories, historyAnchor || { left: 12, top: 12, width: 1, height: 1, right: 13, bottom: 13 }, instance);
      } else {
        panelState.currentCard = null;
        panelState.savedMemoryId = "";
        showInteractionSurfaces({ answer: true, composer: false });
        answerSurface.className = answerSurfaceClass();
        answerSurface.innerHTML = `<div class="notice">${escapeHtml(t("content.recordDeleted", currentLanguage()))}</div>`;
      }
    } else {
      renderAnswerPanel({ instance });
    }
    showToast(t("content.unsavedFromHistory", currentLanguage()));
  }

  function findOrCreateMemory(scope, now) {
    const existing = Object.values(memories).find((memory) => {
      if (memory.termKey !== panelState.termKey || memory.scope !== scope) {
        return false;
      }
      if (scope === "page") {
        return memory.pageUrl === currentPageUrl();
      }
      if (scope === "site") {
        return domainsOverlap(memory.siteDomains || domainFamily(memory.siteHost), domainFamily(hostSiteHost()));
      }
      return true;
    });

    if (existing) {
      return { ...existing, cards: [...(existing.cards || [])] };
    }

    const id = createId("mem");
    return {
      id,
      threadId: panelState.threadId || createId("thread"),
      highlightId: panelState.highlightId || createId("hl"),
      term: panelState.term,
      termKey: panelState.termKey,
      pageTitle: hostPageTitle(),
      pageUrl: currentPageUrl(),
      siteHost: hostSiteHost(),
      siteDomains: domainFamily(hostSiteHost()),
      savedAt: now,
      updatedAt: now,
      saved: true,
      scope,
      reminder: settings.defaultReminder || "hoverWeak",
      cards: []
    };
  }

  async function deleteMemoryCard(memoryId, cardId, instance = getInteractionPanel()) {
    if (instance) activateInteractionPanel(instance);
    const memory = memories[memoryId];
    if (!memory) {
      return;
    }
    const confirmed = window.confirm(t("content.deleteCardConfirm", { term: memory.term }, currentLanguage()));
    if (!confirmed) {
      return;
    }

    const cards = (memory.cards || []).filter((card) => card.id !== cardId);
    if (!cards.length) {
      const next = { ...memories };
      delete next[memoryId];
      memories = next;
    } else {
      memories = { ...memories, [memoryId]: { ...memory, cards, updatedAt: Date.now() } };
    }

    await platform.storage.set({ [STORAGE_KEYS.memories]: memories });
    removeLocalMarksForMemory(memoryId);
    if (memories[memoryId]) {
      renderHistoryPanel([memories[memoryId]], rectToObject(interactionStack.getBoundingClientRect()), instance);
      return;
    }
    if (panelState) {
      panelState.currentCard = null;
      panelState.savedMemoryId = "";
      showInteractionSurfaces({ answer: true, composer: false });
      answerSurface.className = answerSurfaceClass();
      answerSurface.innerHTML = `<div class="notice">${escapeHtml(t("content.recordDeleted", currentLanguage()))}</div>`;
    }
  }

  function toggleSurfaceCollapse(surface) {
    if (!surface) {
      return;
    }
    if (surface.id === "panel") {
      annotationPanelState.collapsed = !annotationPanelState.collapsed;
      surface.classList.toggle("collapsed", annotationPanelState.collapsed);
      return;
    }
    surface.classList.toggle("collapsed");
  }

  function toggleInteractionCollapse(instance = getInteractionPanel()) {
    if (!activateInteractionPanel(instance) || !panelState || !answerSurface || answerSurface.classList.contains("hidden")) {
      return;
    }
    panelState.collapsed = !panelState.collapsed;
    interactionStack.classList.toggle("answer-collapsed", panelState.collapsed);
    collapsedThreadClose?.classList.toggle("hidden", !panelState.collapsed);
    updateQuoteChip();
    keepInteractionInViewport(instance);
  }

  function openMemoryFromMark(mark) {
    const key = mark.getAttribute(TERM_KEY_ATTR) || termKeyFor(mark.textContent);
    const isLocalSavedMark = mark.classList.contains(CSS.localHighlightClass);
    const memoryIds = (mark.getAttribute(MEMORY_ID_ATTR) || "").split(",").filter(Boolean);
    const list = memoryIds
      .map((id) => memories[id])
      .filter(Boolean)
      .filter((memory) => isMemoryApplicable(memory) && (isLocalSavedMark || hasSyncedCards(memory)));
    const fallback = applicableMemories().filter((memory) => memory.termKey === key && hasSyncedCards(memory));
    const memoryList = list.length ? list : fallback;
    if (!memoryList.length) {
      return;
    }
    openMemoryList(memoryList, rectToObject(mark.getBoundingClientRect()));
  }

  function openMemoryList(memoryList, anchorRect) {
    hideHistoryHint();
    hideBubble();
    renderHistoryPanel(memoryList, anchorRect);
  }

  function panelClass() {
    return [
      "surface",
      annotationPanelState.collapsed ? "collapsed" : ""
    ].filter(Boolean).join(" ");
  }

  function answerSurfaceClass() {
    return [
      "answer-surface",
      "response-stack"
    ].filter(Boolean).join(" ");
  }

  function applyThemeVars() {
    if (!host) {
      return;
    }
    const preset = getThemePreset(settings.highlightColor);
    host.style.setProperty("--iai-orange", preset.value);
    host.style.setProperty("--iai-accent", preset.value);
    host.style.setProperty("--iai-accent-strong", preset.strong);
    host.style.setProperty("--iai-accent-rgb", preset.rgb);
    host.style.setProperty("--iai-accent-soft", preset.soft);
    host.style.setProperty("--iai-accent-foreground", preset.foreground);
    host.style.setProperty("--iai-accent-border", preset.border);
    host.style.setProperty("--iai-accent-shadow", preset.shadow);
  }

  function panelIsOpen() {
    return Boolean((panel && !panel.classList.contains("hidden")) || interactionPanels.size);
  }

  function canShowHistoryHint() {
    return UI.canShowHistoryHint({
      annotationOpen: Boolean(panel && !panel.classList.contains("hidden")),
      panels: visibleInteractionPanels().map((instance) => ({
        collapsed: Boolean(instance.state.collapsed),
        streaming: Boolean(instance.state.streaming)
      }))
    });
  }

  function selectCardFromButton(button) {
    const memoryId = button?.dataset?.memoryId;
    const cardId = button?.dataset?.cardId;
    if (!memoryId || !cardId || !panelState) {
      return;
    }
    const memory = memories[memoryId];
    const card = memory?.cards?.find((item) => item.id === cardId);
    if (!memory || !card) {
      return;
    }
    panelState.currentCard = { ...card, memory };
    panelState.savedMemoryId = memory.id;
  }

  function retryLastRequest(instance = getInteractionPanel()) {
    if (!activateInteractionPanel(instance) || !panelState?.retry) {
      return;
    }
    sendQuestion({ ...panelState.retry, instance });
  }

  function threadToText(card) {
    if (!card) {
      return "";
    }
    return [
      t("content.threadQuestion", { query: card.query || "" }, currentLanguage()),
      t("content.threadAnswer", { answer: card.response || "" }, currentLanguage()),
      ...(card.followups || []).flatMap((item) => [
        t("content.threadFollowup", { query: item.query || "" }, currentLanguage()),
        t("content.threadAnswer", { answer: item.response || "" }, currentLanguage())
      ])
    ].join("\n");
  }

  function humanizeContentError(error) {
    const message = String(error?.message || error || t("content.requestFailed", currentLanguage()));
    if (/extension context invalidated/i.test(message)) {
      return t("content.contextInvalidated", currentLanguage());
    }
    return message;
  }

  function buildMessages(term, question, previousResponse, context, previousQuestion = "") {
    const system = [
      t("content.system.1", currentLanguage()),
      t("content.system.2", currentLanguage()),
      t("content.system.3", currentLanguage()),
      t("content.system.4", currentLanguage()),
      t("content.system.5", currentLanguage())
    ].join("\n");
    const contextBlock = formatContextBlock(context);

    if (previousResponse) {
      const previousPrompt = previousQuestion || defaultQuestionFor(term);
      return [
        { role: "system", content: system },
        { role: "user", content: `${t("content.selectedText", currentLanguage())}: ${term}${contextBlock}\n\n${t("content.question", currentLanguage())}: ${previousPrompt}` },
        { role: "assistant", content: previousResponse },
        { role: "user", content: `${t("content.continueAround", { term, question }, currentLanguage())}${contextBlock}` }
      ];
    }

    return [
      { role: "system", content: system },
      { role: "user", content: `${t("content.selectedText", currentLanguage())}: ${term}${contextBlock}\n\n${t("content.question", currentLanguage())}: ${question}` }
    ];
  }

  function streamApi(instance, { messages, onChunk }) {
    const requestId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    return new Promise((resolve, reject) => {
      let settled = false;
      let stream = null;

      function finish(callback, value) {
        if (settled) {
          return;
        }
        settled = true;
        if (instance.stream === stream) instance.stream = null;
        if (activePanelId === instance.id) activePort = instance.stream;
        try {
          stream?.cancel();
        } catch (_) {
          // The stream may already be cancelled.
        }
        callback(value);
      }

      try {
        stream = platform.ai.stream({
          requestId,
          messages,
          onChunk: (chunk) => onChunk(chunk || ""),
          onDone: () => finish(resolve),
          onError: (message) => finish(reject, new Error(message || t("content.apiFailed", currentLanguage()))),
          onDisconnect: () => finish(reject, new Error(t("content.backgroundDisconnected", currentLanguage())))
        });
        instance.stream = stream;
        if (activePanelId === instance.id) activePort = stream;
      } catch (error) {
        reject(error);
      }
    });
  }

  function removeLocalMarksForMemory(memoryId) {
    document.querySelectorAll(`mark.${CSS.localHighlightClass}`).forEach((mark) => {
      const ids = (mark.getAttribute(MEMORY_ID_ATTR) || "").split(",").filter(Boolean);
      if (!ids.includes(memoryId)) {
        return;
      }
      const text = document.createTextNode(mark.textContent || "");
      mark.replaceWith(text);
      text.parentNode?.normalize();
    });
  }

  function applicableMemories() {
    return Object.values(memories).filter(isMemoryApplicable);
  }

  function rebuildMemoryIndex() {
    memoryIndex = P.buildMemoryIndex(memories, isMemoryApplicable, hasSyncedCards, termKeyFor);
  }

  function isMemoryApplicable(memory) {
    if (!memory?.saved) {
      return false;
    }
    if (memory.scope === "page") {
      return memory.pageUrl === currentPageUrl();
    }
    if (memory.scope === "site") {
      return domainsOverlap(memory.siteDomains || domainFamily(memory.siteHost), domainFamily(hostSiteHost()));
    }
    return memory.scope === "all";
  }

  function hasSyncedCards(memory) {
    return (memory.cards || []).length > 0;
  }

  function injectMemoryStyle() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      document.head.appendChild(style);
    }
    const weakColor = "rgba(115, 115, 115, 0.55)";

    style.textContent = `
      mark.${CSS.highlightClass},
      mark.${CSS.localHighlightClass} {
        background: transparent;
        color: inherit;
        cursor: pointer;
        border-radius: 3px;
        padding: 0;
        text-decoration: none;
        -webkit-box-decoration-break: clone;
        box-decoration-break: clone;
      }
      mark.${CSS.highlightClass}:hover,
      mark.${CSS.highlightClass}:focus,
      mark.${CSS.localHighlightClass}:hover,
      mark.${CSS.localHighlightClass}:focus {
        background-image: repeating-linear-gradient(90deg, ${weakColor} 0 2px, transparent 2px 6px);
        background-position: left calc(100% - 0.02em);
        background-size: 100% 2px;
        background-repeat: no-repeat;
      }
      mark.${CSS.highlightClass}:focus,
      mark.${CSS.localHighlightClass}:focus {
        outline: 2px solid rgba(var(--iai-accent-rgb), 0.32);
        outline-offset: 2px;
      }
    `;
  }

  function showPanel(anchorRect, instance = null) {
    hideHistoryHint();
    const target = instance?.root || (annotationPanelState.open ? panel : interactionStack);
    if (!target) return;
    target.classList.remove("hidden");
    window.requestAnimationFrame(() => {
      if (!instance) {
        positionElement(target, anchorRect, { mode: "panel" });
        return;
      }
      const rect = target.getBoundingClientRect();
      const occupied = visibleInteractionPanels(instance.id).map((item) => rectToObject(item.root.getBoundingClientRect()));
      const placement = L.placePanel({
        anchor: anchorRect,
        width: rect.width || 560,
        height: rect.height || 280,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        occupied
      });
      target.style.left = `${Math.round(placement.left)}px`;
      target.style.top = `${Math.round(placement.top)}px`;
    });
  }

  function keepInteractionInViewport(instance = getInteractionPanel()) {
    if (!activateInteractionPanel(instance, { raise: false })) return;
    window.requestAnimationFrame(() => {
      if (!interactionStack || interactionStack.classList.contains("hidden")) {
        return;
      }
      const margin = 12;
      const rect = interactionStack.getBoundingClientRect();
      const left = clamp(rect.left, margin, Math.max(margin, window.innerWidth - rect.width - margin));
      const top = clamp(rect.top, margin, Math.max(margin, window.innerHeight - rect.height - margin));
      interactionStack.style.left = `${Math.round(left)}px`;
      interactionStack.style.top = `${Math.round(top)}px`;
    });
  }

  function closePanel() {
    if (interactionPanels.size) {
      closeInteractionPanel();
      return;
    }
    closeAnnotationPanel();
  }

  function closeAnnotationPanel() {
    const wasDrawer = panel?.classList.contains("annotation-drawer");
    cancelMorph();
    panel?.classList.add("hidden");
    panel?.classList.remove("collapsed", "annotation-drawer", "morph-pending");
    annotationPanelState = { collapsed: false, editingAnnotationId: "", open: false };
    if (wasDrawer) renderAnnotationBasket(false);
  }

  function hideBubble() {
    cancelBubblePress();
    bubble?.classList.add("hidden");
  }

  function positionElement(element, anchorRect, options) {
    const margin = 12;
    const rect = element.getBoundingClientRect();
    const width = rect.width || (options.mode === "bubble" ? 16 : 560);
    const height = rect.height || (options.mode === "bubble" ? 16 : 280);

    if (options.mode === "bubble") {
      let left = anchorRect.right + 8;
      let top = anchorRect.bottom + 8;
      if (left + width > window.innerWidth - margin) {
        left = anchorRect.right - width;
      }
      if (top + height > window.innerHeight - margin) {
        top = anchorRect.top - height - 8;
      }
      element.style.left = `${Math.round(clamp(left, margin, window.innerWidth - width - margin))}px`;
      element.style.top = `${Math.round(clamp(top, margin, window.innerHeight - height - margin))}px`;
      return;
    }

    const center = anchorRect.left + anchorRect.width / 2;
    let left = center - width / 2;
    let top = anchorRect.bottom + 12;
    if (top + height > window.innerHeight - margin) {
      top = anchorRect.top - height - 12;
    }
    if (top + height > window.innerHeight - margin) {
      top = window.innerHeight - height - margin;
    }
    if (top < margin) {
      top = margin;
    }
    element.style.left = `${Math.round(clamp(left, margin, window.innerWidth - width - margin))}px`;
    element.style.top = `${Math.round(top)}px`;
  }

  function lastUsableRect(range) {
    const rects = Array.from(range.getClientRects()).filter((item) => item.width > 0 && item.height > 0);
    if (rects.length) {
      return rects[rects.length - 1];
    }
    const rect = range.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? rect : null;
  }

  function extractSelectionContext(range, term, force) {
    if (!force && !settings.includePageContext) {
      return null;
    }

    const root = findReadableContextRoot(range.commonAncestorContainer);
    if (!root) {
      return null;
    }

    try {
      const beforeRange = document.createRange();
      beforeRange.selectNodeContents(root);
      beforeRange.setEnd(range.startContainer, range.startOffset);

      const afterRange = document.createRange();
      afterRange.selectNodeContents(root);
      afterRange.setStart(range.endContainer, range.endOffset);

      return {
        before: normalizeVisibleText(beforeRange.toString()).slice(-180),
        selected: normalizeVisibleText(term),
        after: normalizeVisibleText(afterRange.toString()).slice(0, 180)
      };
    } catch (error) {
      console.warn("[喏这里] Could not extract context:", error);
      return null;
    }
  }

  function findReadableContextRoot(node) {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    if (!element) {
      return null;
    }
    return element.closest?.("p, li, blockquote, article, section, main, [data-message-author-role], [class*='message'], [class*='markdown']") || element;
  }

  function ensureResponseNode(instance = getInteractionPanel()) {
    const surface = instance?.answerSurface;
    let responseNode = surface?.querySelector(".response-card.latest .response");
    if (!responseNode) {
      const body = surface?.querySelector(".response-card.latest .response-body");
      if (!body) {
        throw new Error("Missing active response card");
      }
      responseNode = document.createElement("div");
      responseNode.className = "response";
      body.appendChild(responseNode);
    }
    return responseNode;
  }

  function updateSelectionActions() {
    const selected = getSelectedResponseExcerpt();
    shadow.querySelectorAll(".response-favourite[data-message-id]").forEach((save) => {
      if (save.dataset.action === "unsave-answer" || save.disabled) return;
      const excerpt = selected?.messageId === save.dataset.messageId ? selected.text : "";
      const label = excerpt ? t("content.saveExcerpt", currentLanguage()) : t("content.save", currentLanguage());
      save.dataset.action = excerpt ? "save-excerpt" : "save-answer";
      save.title = label;
      save.setAttribute("aria-label", label);
    });
  }

  function getSelectedResponseExcerpt(expectedMessageId = "") {
    const selection = shadow.getSelection?.() || document.getSelection();
    const text = normalizeVisibleText(selection?.toString() || "");
    if (!text) {
      return "";
    }
    const range = selection.rangeCount ? selection.getRangeAt(0) : null;
    const container = range?.commonAncestorContainer;
    const element = container?.nodeType === Node.ELEMENT_NODE ? container : container?.parentElement;
    const response = element?.closest?.(".response[data-message-id]");
    if (!response) {
      return "";
    }
    const messageId = response.dataset.messageId || "";
    if (expectedMessageId && messageId !== expectedMessageId) {
      return "";
    }
    return expectedMessageId ? text.slice(0, 1200) : { messageId, text: text.slice(0, 1200) };
  }

  function showError(message, retryable = false, instance = getInteractionPanel()) {
    const node = instance?.composerError;
    if (node) {
      node.classList.add("error");
      node.innerHTML = `
        <span>${escapeHtml(message)}</span>
        ${retryable ? `<button class="button" type="button" data-action="retry-request">${escapeHtml(t("content.retry", currentLanguage()))}</button>` : ""}
      `;
      node.classList.remove("hidden");
    }
  }

  function clearError(instance = getInteractionPanel()) {
    const node = instance?.composerError;
    if (node) {
      node.textContent = "";
      node.classList.add("error");
      node.classList.add("hidden");
    }
  }

  function focusQuestionSoon(instance = getInteractionPanel()) {
    window.setTimeout(() => {
      const textarea = instance?.composerSurface?.querySelector(".inlineai-question");
      if (!textarea || textarea.closest(".hidden")) {
        return;
      }
      textarea.focus();
      textarea.select();
      autoGrowTextarea(textarea);
    }, 40);
  }

  function autoGrowTextarea(textarea) {
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 80)}px`;
  }

  function showToast(message) {
    if (!toast) {
      return;
    }
    toast.textContent = message;
    toast.classList.remove("hidden");
    window.clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => toast.classList.add("hidden"), 2600);
  }

  function defaultQuestionFor(term) {
    return String(settings.defaultQuestion || "").replaceAll("{{term}}", term);
  }

  function bubbleActionLabel() {
    return t(
      settings.selectionActionPriority === "annotationFirst"
        ? "content.bubbleAnnotationFirstTitle"
        : "content.bubbleExplanationFirstTitle",
      currentLanguage()
    );
  }

  function readyToastLabel() {
    return t(
      settings.selectionActionPriority === "annotationFirst"
        ? "content.readyToastAnnotationFirst"
        : "content.readyToastExplanationFirst",
      currentLanguage()
    );
  }

  function formatContextBlock(context) {
    if (!settings.includePageContext || !context || (!context.before && !context.after)) {
      return "";
    }
    return `\n\n${t("content.contextTitle", currentLanguage())}:\n${t("content.contextBefore", currentLanguage())}: ${context.before || t("content.none", currentLanguage())}\n${t("content.contextSelected", currentLanguage())}: ${context.selected || t("content.none", currentLanguage())}\n${t("content.contextAfter", currentLanguage())}: ${context.after || t("content.none", currentLanguage())}`;
  }

  function currentLanguage() {
    return getEffectiveLanguage(settings);
  }

  function updateLocalizedShellLabels() {
    if (!host) {
      return;
    }
    host.style.setProperty("--iai-waiting-text", JSON.stringify(t("content.waiting", currentLanguage())));
    if (bubble) {
      const bubbleLabel = bubbleActionLabel();
      bubble.title = bubbleLabel;
      bubble.setAttribute("aria-label", bubbleLabel);
    }
    if (historyHint) {
      historyHint.title = t("content.historyHintTitle", currentLanguage());
      historyHint.setAttribute("aria-label", historyHint.title);
    }
    if (panel) {
      panel.setAttribute("aria-label", t("app.dialogLabel", currentLanguage()));
    }
    const activeBeforeLocalization = getInteractionPanel();
    interactionPanels.forEach((instance) => {
      activateInteractionPanel(instance, { raise: false });
      interactionStack.setAttribute("aria-label", t("app.dialogLabel", currentLanguage()));
      updateQuoteChip();
    });
    if (activeBeforeLocalization) activateInteractionPanel(activeBeforeLocalization, { raise: false });
    if (activeAnnotationBatch) {
      renderAnnotationBasket(false);
    }
  }

  function renderMarkdown(text) {
    const escaped = escapeHtml(text || "");
    return escaped
      .replace(/```([\s\S]*?)```/g, "<pre><code>$1</code></pre>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\n{2,}/g, "</p><p>")
      .replace(/\n/g, "<br>")
      .replace(/^(.+)$/s, "<p>$1</p>");
  }

  function escapeHtml(value) {
    return String(value || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function normalizeVisibleText(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }

  function truncateTitle(value, limit = 42) {
    const text = normalizeVisibleText(value);
    return text.length > limit ? `${text.slice(0, limit)}...` : text;
  }

  function termKeyFor(term) {
    const normalized = normalizeVisibleText(term);
    return (settings.caseSensitive ? normalized : normalized.toLowerCase()).slice(0, LIMITS.maxTermKeyLength);
  }

  function currentPageUrl() {
    return platform.context?.currentDocument?.().url || `${location.origin}${location.pathname}${location.search}`;
  }

  function hostPageIdentity() {
    return platform.context?.currentScope?.().pageIdentity || location.href;
  }

  function hostPageTitle() {
    return platform.context?.currentDocument?.().title || document.title || location.href;
  }

  function hostSiteHost() {
    return platform.context?.currentDocument?.().host || location.hostname;
  }

  function domainFamily(hostname) {
    const host = String(hostname || "").toLowerCase().replace(/^\.+|\.+$/g, "");
    if (!host) {
      return [];
    }
    if (host === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
      return [host];
    }
    const parts = host.split(".").filter(Boolean);
    const domains = new Set([host]);
    for (let index = 0; index <= parts.length - 2; index += 1) {
      domains.add(parts.slice(index).join("."));
    }
    return Array.from(domains);
  }

  function domainsOverlap(left, right) {
    const leftSet = new Set((left || []).map((item) => String(item).toLowerCase()));
    return (right || []).some((item) => leftSet.has(String(item).toLowerCase()));
  }

  function annotationPageKey() {
    return platform.context?.currentScope?.().pageKey || A.pageKeyFor(location);
  }

  async function loadActiveAnnotationBatch() {
    const id = activeAnnotationBatches[annotationPageKey()];
    activeAnnotationBatch = id && annotationBatches[id] ? A.normalizeBatch(annotationBatches[id]) : null;
    annotationRanges.clear();
    if (activeAnnotationBatch?.items?.length) {
      ensureFullUi();
      const restoredRanges = AR.restoreAnchors(activeAnnotationBatch.items);
      for (const item of activeAnnotationBatch.items) {
        const restored = restoredRanges.get(item.id) || { range: null, matchCount: 0 };
        if (restored.range) annotationRanges.set(item.id, restored.range);
        item.anchorState = restored.range ? "ready" : "missing";
        item.matchCount = Math.max(item.matchCount || 1, restored.matchCount || 0);
      }
      bindAnnotationObservers();
      renderAnnotationBasket(false);
      scheduleAnnotationHighlights();
    } else {
      clearAnnotationUi();
    }
  }

  function scheduleActiveAnnotationReload() {
    window.clearTimeout(annotationReloadTimer);
    annotationReloadTimer = window.setTimeout(() => {
      annotationReloadTimer = null;
      void loadActiveAnnotationBatch();
    }, 0);
  }

  async function saveActiveAnnotationBatch() {
    if (!activeAnnotationBatch) return;
    activeAnnotationBatch = A.normalizeBatch(activeAnnotationBatch);
    activeAnnotationBatch.updatedAt = Date.now();
    annotationBatches[activeAnnotationBatch.id] = activeAnnotationBatch;
    if (!A.canTransition(activeAnnotationBatch.status, A.STATUS.collecting) &&
        [A.STATUS.injected, A.STATUS.copiedManual, A.STATUS.pastedAfterFallback].includes(activeAnnotationBatch.status)) {
      delete activeAnnotationBatches[activeAnnotationBatch.pageKey];
    } else {
      activeAnnotationBatches[activeAnnotationBatch.pageKey] = activeAnnotationBatch.id;
    }
    lastLocalAnnotationWrite = {
      id: activeAnnotationBatch.id,
      pageKey: activeAnnotationBatch.pageKey,
      updatedAt: activeAnnotationBatch.updatedAt
    };
    await platform.storage.set({
      [STORAGE_KEYS.annotationBatches]: annotationBatches,
      [STORAGE_KEYS.activeAnnotationBatches]: activeAnnotationBatches
    });
    syncAnnotationPasteListeners();
  }

  async function saveAnnotationFromPanel() {
    const instance = getInteractionPanel();
    const input = instance?.composerSurface?.querySelector(".inlineai-question");
    const note = String(input?.value || "").trim();
    if (!note) return showError(t("content.annotationNeedNote", currentLanguage()));
    if (!selectionState?.range || selectionState.term.length > LIMITS.maxAnnotationSelectionLength) {
      return showError(t("content.annotationSelectionTooLong", currentLanguage()));
    }
    if (note.length > LIMITS.maxAnnotationNoteLength) return showError(t("content.annotationTooLong", currentLanguage()));
    if (activeAnnotationBatch?.items?.length >= LIMITS.maxAnnotationsPerBatch) {
      return showError(t("content.annotationLimit", currentLanguage()));
    }

    const pageKey = annotationPageKey();
    if (!activeAnnotationBatch || activeAnnotationBatch.pageKey !== pageKey) {
      activeAnnotationBatch = A.createBatch({
        pageKey,
        pageUrl: hostPageIdentity(),
        pageTitle: hostPageTitle(),
        siteHost: hostSiteHost()
      });
    }
    if (activeAnnotationBatch.status === A.STATUS.copiedPendingPaste) activeAnnotationBatch = A.resetAfterEdit(activeAnnotationBatch);
    const now = Date.now();
    const anchorRange = (platform.context?.resolveAnchor?.(selectionState)) || selectionState.range;
    const item = A.normalizeItem({
      id: A.createId("annotation"),
      quote: selectionState.term,
      note,
      context: selectionState.annotationContext,
      anchor: AR.createAnchor(anchorRange, selectionState.term),
      order: activeAnnotationBatch.items.length,
      createdAt: now,
      updatedAt: now
    }, activeAnnotationBatch.items.length);
    activeAnnotationBatch.items.push(item);
    if (selectionState.dsh) {
      item.dsh = { host: "dsh", ...selectionState.dsh };
    }
    annotationRanges.set(item.id, anchorRange.cloneRange());
    await saveActiveAnnotationBatch();
    closeInteractionPanel(instance);
    hideBubble();
    window.getSelection()?.removeAllRanges();
    bindAnnotationObservers();
    scheduleAnnotationHighlights();
    renderAnnotationBasket(true);
  }

  function renderAnnotationBasket(expanded) {
    if (!activeAnnotationBatch?.items?.length) return clearAnnotationUi();
    const count = activeAnnotationBatch.items.length;
    const copied = activeAnnotationBatch.status === A.STATUS.copiedPendingPaste;
    if (expanded && !copied) {
      annotationBasketExpandedUntil = Date.now() + 4000;
    }
    const showExpanded = copied || Date.now() < annotationBasketExpandedUntil;
    clearAnnotationBasketTimers();
    annotationBasket.classList.remove("hidden", "dragging", "compacting");
    annotationBasket.classList.toggle("compact", !showExpanded);
    annotationBasket.classList.toggle("copied", copied);
    if (copied) {
      annotationBasket.innerHTML = `<span class="annotation-basket-label">${escapeHtml(t("content.annotationCopied", currentLanguage()))}</span><span class="annotation-basket-check" aria-hidden="true">✓</span>`;
    } else {
      const labelKey = count === 1 ? "content.annotationBasketLabelOne" : "content.annotationBasketLabelMany";
      annotationBasket.innerHTML = `<span class="annotation-basket-count">${count}</span><span class="annotation-basket-label">${escapeHtml(t(labelKey, currentLanguage()))}</span>`;
    }
    const basketAria = t("content.annotationBasketAria", { count }, currentLanguage());
    annotationBasket.setAttribute("aria-label", copied ? `${t("content.annotationCopied", currentLanguage())}. ${basketAria}` : basketAria);
    annotationBasket.setAttribute("title", t("content.annotationSaved", { count }, currentLanguage()));
    if (showExpanded && !copied) {
      const remaining = Math.max(0, annotationBasketExpandedUntil - Date.now());
      annotationBasketTimer = window.setTimeout(() => {
        annotationBasket.classList.add("compacting");
        annotationBasketCompactTimer = window.setTimeout(() => renderAnnotationBasket(false), 200);
      }, remaining);
    }
  }

  function clearAnnotationBasketTimers() {
    window.clearTimeout(annotationBasketTimer);
    window.clearTimeout(annotationBasketCompactTimer);
    annotationBasketTimer = null;
    annotationBasketCompactTimer = null;
  }

  function openAnnotationPanel(annotationId) {
    if (!activeAnnotationBatch?.items?.length) return;
    const originRect = annotationBasket && !annotationBasket.classList.contains("hidden")
      ? rectToObject(annotationBasket.getBoundingClientRect())
      : null;
    annotationPanelState = { mode: "annotations", editingAnnotationId: annotationId || "", collapsed: false, open: true };
    renderAnnotationPanel(annotationId || "");
    panel.classList.add("annotation-drawer", "morph-pending");
    panel.classList.remove("hidden");
    panel.style.removeProperty("left");
    panel.style.removeProperty("top");
    panel.style.removeProperty("width");
    panel.style.removeProperty("height");
    annotationBasket?.classList.add("hidden");
    window.requestAnimationFrame(() => {
      const targetRect = rectToObject(panel.getBoundingClientRect());
      animateMorph(originRect, targetRect, "drawer", () => panel.classList.remove("morph-pending"));
    });
  }

  function renderAnnotationPanel(editingId) {
    if (!activeAnnotationBatch) return closeAnnotationPanel();
    const items = A.sortItems(activeAnnotationBatch.items);
    const info = A.payloadInfo(activeAnnotationBatch, currentLanguage());
    annotationPanelState = { mode: "annotations", editingAnnotationId: editingId || "", collapsed: false, open: true };
    const cards = items.map((item) => {
      const editing = item.id === editingId;
      const preview = annotationPreviewParts(item);
      return `<article class="annotation-card" data-annotation-id="${escapeHtml(item.id)}">
        <button class="annotation-delete" type="button" data-action="delete-annotation" data-annotation-id="${escapeHtml(item.id)}" aria-label="${escapeHtml(t("content.annotationDelete", currentLanguage()))}">×</button>
        <blockquote class="annotation-quote"><span>${escapeHtml(preview.before)}</span><strong>${escapeHtml(item.quote)}</strong><span>${escapeHtml(preview.after)}</span>${item.anchorState === "missing" ? `<small class="annotation-location-note">${escapeHtml(t("content.annotationAnchorMissing", currentLanguage()))}</small>` : ""}</blockquote>
        ${editing ? `<textarea class="annotation-edit-area" data-annotation-edit="${escapeHtml(item.id)}" maxlength="${LIMITS.maxAnnotationNoteLength}" aria-label="${escapeHtml(t("content.annotationEdit", currentLanguage()))}">${escapeHtml(item.note)}</textarea>` : `<button class="annotation-note-button" type="button" data-action="edit-annotation" data-annotation-id="${escapeHtml(item.id)}">${escapeHtml(item.note)}</button>`}
      </article>`;
    }).join("");
    panel.className = `${panelClass()} annotation-panel annotation-drawer`;
    panel.innerHTML = surfaceShell(t("content.annotationPanelTitle", { count: items.length }, currentLanguage()), "", `
      ${info.tooLong ? `<div class="notice error">${escapeHtml(t("content.annotationTooLong", currentLanguage()))}</div>` : ""}
      <div class="annotation-list">${cards}</div>
      <div class="annotation-footer"><button class="button primary" type="button" data-action="copy-annotation-batch" ${info.tooLong ? "disabled" : ""}>${escapeHtml(t("content.annotationCopyAll", currentLanguage()))}</button></div>
    `, { closeAction: "close-annotation-panel", resizable: false });
    if (editingId) window.setTimeout(() => {
      const editor = findAnnotationEditArea(editingId);
      editor?.focus();
      editor?.setSelectionRange?.(editor.value.length, editor.value.length);
    }, 0);
  }

  function annotationPreviewParts(item) {
    const sideLimit = 44;
    const rawBefore = A.normalizeText(item.context?.before || "");
    const rawAfter = A.normalizeText(item.context?.after || "");
    const before = rawBefore.length > sideLimit ? `…${rawBefore.slice(-sideLimit)}` : rawBefore;
    const after = rawAfter.length > sideLimit ? `${rawAfter.slice(0, sideLimit)}…` : rawAfter;
    return {
      before: before ? `${before} ` : "",
      after: after ? ` ${after}` : ""
    };
  }

  async function saveAnnotationEdit(id, { rerender = true } = {}) {
    const item = activeAnnotationBatch?.items.find((entry) => entry.id === id);
    const textarea = findAnnotationEditArea(id);
    const note = String(textarea?.value || "").trim();
    if (!item || !note) return showToast(t("content.annotationNeedNote", currentLanguage()));
    item.note = note.slice(0, LIMITS.maxAnnotationNoteLength);
    item.updatedAt = Date.now();
    const wasPending = activeAnnotationBatch.status === A.STATUS.copiedPendingPaste;
    activeAnnotationBatch = A.resetAfterEdit(activeAnnotationBatch);
    await saveActiveAnnotationBatch();
    if (rerender && activeAnnotationBatch) renderAnnotationPanel("");
    renderAnnotationBasket(true);
    if (wasPending) showToast(t("content.annotationChangedAfterCopy", currentLanguage()));
  }

  function findAnnotationEditArea(id) {
    return Array.from(panel?.querySelectorAll?.("[data-annotation-edit]") || [])
      .find((element) => element.dataset.annotationEdit === id) || null;
  }

  async function deleteAnnotation(id) {
    if (!activeAnnotationBatch) return;
    activeAnnotationBatch.items = activeAnnotationBatch.items.filter((item) => item.id !== id);
    annotationRanges.delete(id);
    if (!activeAnnotationBatch.items.length) {
      delete annotationBatches[activeAnnotationBatch.id];
      delete activeAnnotationBatches[activeAnnotationBatch.pageKey];
      activeAnnotationBatch = null;
      await platform.storage.set({ [STORAGE_KEYS.annotationBatches]: annotationBatches, [STORAGE_KEYS.activeAnnotationBatches]: activeAnnotationBatches });
      closeAnnotationPanel();
      clearAnnotationUi();
      showToast(t("content.annotationEmptyAfterDelete", currentLanguage()));
      return;
    }
    activeAnnotationBatch.items = A.sortItems(activeAnnotationBatch.items);
    activeAnnotationBatch = A.resetAfterEdit(activeAnnotationBatch);
    await saveActiveAnnotationBatch();
    renderAnnotationPanel("");
    renderAnnotationBasket(true);
    scheduleAnnotationHighlights();
  }

  function bindAnnotationObservers() {
    if (annotationObserver || !activeAnnotationBatch) return;
    bindAnnotationViewportListeners();
    syncAnnotationPasteListeners();
    annotationObserver = new MutationObserver(scheduleAnnotationMutationHighlights);
    annotationObserver.observe(document.body, { childList: true, subtree: true });
    if (globalThis.ResizeObserver) {
      annotationResizeObserver = new ResizeObserver(scheduleAnnotationHighlights);
      annotationResizeObserver.observe(document.documentElement);
    }
  }

  function scheduleAnnotationHighlights() {
    if (!activeAnnotationBatch || annotationFrame) return;
    annotationFrame = requestAnimationFrame(() => {
      annotationFrame = 0;
      renderAnnotationHighlights();
    });
  }

  function scheduleAnnotationMutationHighlights() {
    if (annotationMutationTimer || !activeAnnotationBatch) return;
    annotationMutationTimer = window.setTimeout(() => {
      annotationMutationTimer = null;
      scheduleAnnotationHighlights();
    }, 100);
  }

  function renderAnnotationHighlights() {
    if (!activeAnnotationBatch) return clearAnnotationUi();
    annotationHighlightLayer.innerHTML = "";
    annotationRectCache = [];
    const fragment = document.createDocumentFragment();
    for (const item of activeAnnotationBatch.items) {
      let range = annotationRanges.get(item.id);
      if (!range || !range.startContainer?.isConnected || A.comparableText(range.toString()) !== A.comparableText(item.quote)) {
        const restored = AR.restoreAnchor(item.anchor);
        range = restored.range;
        item.anchorState = range ? "ready" : "missing";
        item.matchCount = Math.max(item.matchCount || 1, restored.matchCount || 0);
        if (range) annotationRanges.set(item.id, range);
      }
      if (!range) continue;
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 1 && rect.height > 1).map(rectToObject);
      annotationRectCache.push({ annotationId: item.id, rects });
      rects.forEach((rect) => {
        const mark = document.createElement("span");
        mark.className = "annotation-highlight";
        mark.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`;
        fragment.appendChild(mark);
      });
    }
    annotationHighlightLayer.appendChild(fragment);
  }

  function clearAnnotationUi() {
    clearAnnotationBasketTimers();
    annotationBasketExpandedUntil = 0;
    lastLocalAnnotationWrite = null;
    annotationBasket?.classList.add("hidden");
    annotationHighlightLayer && (annotationHighlightLayer.innerHTML = "");
    window.clearTimeout(annotationMutationTimer);
    annotationMutationTimer = null;
    editorDropTarget?.classList.add("hidden");
    annotationRectCache = [];
    annotationObserver?.disconnect();
    annotationObserver = null;
    annotationResizeObserver?.disconnect();
    annotationResizeObserver = null;
    unbindAnnotationViewportListeners();
    unbindAnnotationDragListeners();
    unbindAnnotationPasteListeners();
  }

  function handleAnnotationViewportChange() {
    hideHistoryHint();
    scheduleAnnotationHighlights();
  }

  function bindAnnotationViewportListeners() {
    if (annotationViewportListenersBound) return;
    document.addEventListener("scroll", handleAnnotationViewportChange, true);
    window.addEventListener("resize", handleAnnotationViewportChange, { passive: true });
    annotationViewportListenersBound = true;
  }

  function unbindAnnotationViewportListeners() {
    if (!annotationViewportListenersBound) return;
    document.removeEventListener("scroll", handleAnnotationViewportChange, true);
    window.removeEventListener("resize", handleAnnotationViewportChange);
    annotationViewportListenersBound = false;
  }

  function bindAnnotationDragListeners() {
    if (annotationDragListenersBound) return;
    document.addEventListener("dragover", handleAnnotationDragOver, true);
    document.addEventListener("drop", handleAnnotationDrop, true);
    document.addEventListener("dragend", endAnnotationDrag, true);
    annotationDragListenersBound = true;
  }

  function unbindAnnotationDragListeners() {
    if (!annotationDragListenersBound) return;
    document.removeEventListener("dragover", handleAnnotationDragOver, true);
    document.removeEventListener("drop", handleAnnotationDrop, true);
    document.removeEventListener("dragend", endAnnotationDrag, true);
    annotationDragListenersBound = false;
  }

  function syncAnnotationPasteListeners() {
    if (activeAnnotationBatch?.status === A.STATUS.copiedPendingPaste) {
      if (annotationPasteListenersBound) return;
      document.addEventListener("paste", handleAnnotationPaste, true);
      document.addEventListener("beforeinput", handleAnnotationBeforeInput, true);
      document.addEventListener("input", handleAnnotationInput, true);
      annotationPasteListenersBound = true;
      return;
    }
    unbindAnnotationPasteListeners();
  }

  function unbindAnnotationPasteListeners() {
    if (!annotationPasteListenersBound) return;
    document.removeEventListener("paste", handleAnnotationPaste, true);
    document.removeEventListener("beforeinput", handleAnnotationBeforeInput, true);
    document.removeEventListener("input", handleAnnotationInput, true);
    annotationPasteListenersBound = false;
    pendingPasteSignal = null;
  }

  async function checkAnnotationPageChange() {
    if (hostPageIdentity() === lastKnownHref) return;
    lastKnownHref = hostPageIdentity();
    if (activeAnnotationBatch) await saveActiveAnnotationBatch();
    clearAnnotationUi();
    await loadActiveAnnotationBatch();
  }

  function handleAnnotationBasketDragStart(event) {
    if (!activeAnnotationBatch) return event.preventDefault();
    const info = A.payloadInfo(activeAnnotationBatch, currentLanguage());
    if (info.tooLong) {
      event.preventDefault();
      showToast(t("content.annotationTooLong", currentLanguage()));
      return;
    }
    annotationInteraction = { startedAt: Date.now(), dragged: true, payload: info.text, payloadHash: info.hash };
    bindAnnotationDragListeners();
    event.dataTransfer.setData("text/plain", info.text);
    event.dataTransfer.effectAllowed = "copy";
    const ghost = document.createElement("div");
    ghost.textContent = `${activeAnnotationBatch.items.length}`;
    ghost.style.cssText = "position:fixed;top:-100px;width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:#1d4ed8;color:white;font:bold 15px sans-serif;";
    document.body.appendChild(ghost);
    event.dataTransfer.setDragImage(ghost, 22, 22);
    setTimeout(() => ghost.remove(), 0);
    annotationBasket.classList.add("dragging");
  }

  function handleAnnotationDragOver(event) {
    if (!annotationInteraction?.dragged) return;
    const found = (platform.composer?.hitTest?.(event.clientX, event.clientY)) || AR.editorAtPoint(event.clientX, event.clientY);
    if (!found) {
      annotationDropEditor = null;
      editorDropTarget.classList.add("hidden");
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    annotationDropEditor = found;
    const rect = found.rect || found.root.getBoundingClientRect();
    editorDropTarget.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`;
    editorDropTarget.querySelector("span").textContent = t("content.annotationDrop", { count: activeAnnotationBatch.items.length }, currentLanguage());
    editorDropTarget.classList.remove("hidden");
  }

  async function handleAnnotationDrop(event) {
    if (!annotationInteraction?.dragged || !annotationDropEditor || !activeAnnotationBatch) return;
    event.preventDefault();
    const payload = annotationInteraction.payload;
    activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.injecting, {
      delivery: { method: "drag", payloadHash: annotationInteraction.payloadHash, failureReason: "" }
    });
    await saveActiveAnnotationBatch();
    const result = platform.composer?.insertText
      ? await platform.composer.insertText(payload)
      : await AR.injectAndVerify(annotationDropEditor, payload);
    if (result.ok) {
      activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.injected, { delivery: { method: "drag" } });
      await completeAnnotationBatch(t("content.annotationInserted", currentLanguage()));
    } else {
      await fallbackCopyAnnotation(payload, `verification_failed:${result.adapterId}`);
    }
    endAnnotationDrag();
  }

  function endAnnotationDrag() {
    annotationBasket?.classList.remove("dragging");
    editorDropTarget?.classList.add("hidden");
    annotationDropEditor = null;
    unbindAnnotationDragListeners();
    if (annotationInteraction) setTimeout(() => { annotationInteraction = null; }, 80);
  }

  async function fallbackCopyAnnotation(payload, reason) {
    const copied = await AR.copyTextToClipboard(payload);
    if (copied.ok) {
      activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.copiedPendingPaste, {
        delivery: { method: "clipboard_fallback", payloadHash: A.hashText(payload), failureReason: reason }
      });
      await saveActiveAnnotationBatch();
      syncAnnotationPasteListeners();
      renderAnnotationBasket(true);
      showToast(t("content.annotationFallbackCopied", currentLanguage()));
    } else {
      activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.collecting, { delivery: { failureReason: String(copied.error || reason) } });
      await saveActiveAnnotationBatch();
      syncAnnotationPasteListeners();
      renderAnnotationBasket(true);
      showToast(t("content.annotationFallbackFailed", currentLanguage()));
    }
  }

  async function copyAnnotationBatchManually() {
    if (!activeAnnotationBatch) return;
    const visibleEditor = panel?.querySelector?.(".annotation-edit-area");
    if (visibleEditor) await saveAnnotationEdit(visibleEditor.dataset.annotationEdit, { rerender: false });
    if (!activeAnnotationBatch) return;
    const info = A.payloadInfo(activeAnnotationBatch, currentLanguage());
    if (info.tooLong) return showToast(t("content.annotationTooLong", currentLanguage()));
    const copied = await AR.copyTextToClipboard(info.text);
    if (!copied.ok) return showToast(t("content.annotationCopyFailed", currentLanguage()));
    activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.copiedManual, {
      delivery: { method: "clipboard_manual", payloadHash: info.hash, failureReason: "" }
    });
    const found = AR.likelyEditor();
    await completeAnnotationBatch(found ? t("content.annotationPasteHere", currentLanguage()) : t("content.annotationPasteToAi", currentLanguage()));
  }

  async function completeAnnotationBatch(message) {
    const completed = activeAnnotationBatch;
    await saveActiveAnnotationBatch();
    delete activeAnnotationBatches[completed.pageKey];
    await platform.storage.set({ [STORAGE_KEYS.activeAnnotationBatches]: activeAnnotationBatches });
    activeAnnotationBatch = null;
    annotationRanges.clear();
    closeAnnotationPanel();
    clearAnnotationUi();
    showToast(`${message} ${t("content.annotationHistoryHint", currentLanguage())}`);
  }

  function handleAnnotationPaste(event) {
    if (activeAnnotationBatch?.status !== A.STATUS.copiedPendingPaste) return;
    const pastedText = event.clipboardData?.getData("text/plain") || "";
    pendingPasteSignal = { target: event.target, pastedText, pasteEvent: true, inputType: "insertFromPaste", at: Date.now() };
    setTimeout(checkPendingAnnotationPaste, 0);
  }

  function handleAnnotationBeforeInput(event) {
    if (activeAnnotationBatch?.status !== A.STATUS.copiedPendingPaste || event.inputType !== "insertFromPaste") return;
    pendingPasteSignal = { target: event.target, pastedText: event.data || pendingPasteSignal?.pastedText || "", pasteEvent: Boolean(pendingPasteSignal?.pasteEvent), inputType: event.inputType, at: Date.now() };
  }

  function handleAnnotationInput(event) {
    if (activeAnnotationBatch?.status !== A.STATUS.copiedPendingPaste || event.inputType !== "insertFromPaste") return;
    if (pendingPasteSignal) pendingPasteSignal.target = event.target;
    setTimeout(checkPendingAnnotationPaste, 0);
  }

  async function checkPendingAnnotationPaste() {
    if (!pendingPasteSignal || !activeAnnotationBatch || Date.now() - pendingPasteSignal.at > 1500) return;
    const found = AR.findAdapter(pendingPasteSignal.target);
    if (!found) return;
    const payload = A.buildAnnotationPrompt(activeAnnotationBatch, currentLanguage());
    const editorText = found.adapter.readText(found.root);
    if (!A.matchesPayload({ payload, pastedText: pendingPasteSignal.pastedText, editorText, inputType: pendingPasteSignal.inputType, pasteEvent: pendingPasteSignal.pasteEvent })) return;
    activeAnnotationBatch = A.transitionBatch(activeAnnotationBatch, A.STATUS.pastedAfterFallback, { delivery: { method: "paste_after_fallback" } });
    pendingPasteSignal = null;
    await completeAnnotationBatch(t("content.annotationPasteComplete", currentLanguage()));
  }

  function rectToObject(rect) {
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height
    };
  }

  function createId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
  }

  function isSelectableTerm(term) {
    if (!term || term.length > LIMITS.maxAnnotationSelectionLength) {
      return false;
    }
    if (/[\u3400-\u9fff]/.test(term)) {
      return term.length >= 1;
    }
    return term.length >= 2;
  }

  function isInsideInlineAi(node) {
    if (!node) {
      return false;
    }
    const root = node.getRootNode?.();
    if (root === shadow) {
      return true;
    }
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    return Boolean(element?.closest?.(`#${ROOT_ID}`));
  }

  function isInsideEditable(node) {
    const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    return Boolean(element?.closest?.("input, textarea, select, button, [contenteditable='true'], [contenteditable='']"));
  }

  function setMountRoot(root) {
    uiMountRoot = root || null;
    if (!host || !uiMountRoot) {
      return;
    }
    if (host.parentElement !== uiMountRoot) {
      uiMountRoot.appendChild(host);
    }
  }

  globalThis.InlineAIContentHost = Object.freeze({
    setMountRoot,
    getShadowHost: () => host,
    getPanelState: () => panelState,
    getQuoteChip: () => quoteChip,
    getAnswerSurface: () => answerSurface,
    getInteractionStack: () => interactionStack
  });

})();
