var React = require('react');

(function exposeDshHistorySurface(global) {
  var store = {
    open: false,
    tab: 'explanations',
    scope: 'all',
    query: '',
    expanded: [],
    memories: {},
    annotationBatches: {},
    activeAnnotationBatches: {},
    settings: null,
    status: '',
    listeners: new Set(),
    subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
    emit() { this.listeners.forEach((fn) => fn()); },
    update(patch) {
      Object.assign(this, patch);
      this.emit();
    },
    toggleExpanded(key) {
      const index = this.expanded.indexOf(key);
      if (index >= 0) this.expanded.splice(index, 1);
      else this.expanded.push(key);
      this.emit();
    },
    isExpanded(key) { return this.expanded.includes(key); },
    async refresh() {
      const C = global.InlineAIConstants;
      const adapter = global.DshStorageAdapter;
      const platform = global.InlineAPlatform && global.InlineAPlatform.current ? global.InlineAPlatform.current() : null;
      if (!C || !adapter || !platform) return;
      const stored = await adapter.get([
        C.STORAGE_KEYS.settings,
        C.STORAGE_KEYS.memories,
        C.STORAGE_KEYS.annotationBatches,
        C.STORAGE_KEYS.activeAnnotationBatches
      ]);
      this.update({
        settings: C.mergeSettings(stored[C.STORAGE_KEYS.settings]),
        memories: C.normalizeMemoryCards(stored[C.STORAGE_KEYS.memories] || {}),
        annotationBatches: stored[C.STORAGE_KEYS.annotationBatches] || {},
        activeAnnotationBatches: stored[C.STORAGE_KEYS.activeAnnotationBatches] || {}
      });
    }
  };

  function currentLanguage() {
    const C = global.InlineAIConstants;
    if (!C) return 'zh';
    return C.getEffectiveLanguage(store.settings || {});
  }

  function currentDocument() {
    const platform = global.InlineAPlatform && global.InlineAPlatform.current ? global.InlineAPlatform.current() : null;
    const doc = platform && platform.context ? platform.context.currentDocument() : null;
    return doc || { url: location.href, host: location.hostname };
  }

  function currentPlatform() {
    return global.InlineAPlatform && global.InlineAPlatform.current ? global.InlineAPlatform.current() : null;
  }

  function platformStorage() {
    return currentPlatform() ? currentPlatform().storage : null;
  }

  async function persist(values) {
    const storage = platformStorage();
    if (storage) {
      await storage.set(values);
    }
    await store.refresh();
  }

  async function copyText(text, message) {
    try {
      await navigator.clipboard.writeText(text);
      store.update({ status: message });
      window.clearTimeout(copyText.timer);
      copyText.timer = window.setTimeout(() => store.update({ status: '' }), 2000);
    } catch (_) {
      store.update({ status: String(_ || 'copy failed') });
    }
  }

  function openSessionFromPageUrl(pageUrl) {
    const match = /^dsh-session:(.+)$/.exec(String(pageUrl || ''));
    if (!match) return false;
    const ctx = global.__LOOK_HERE_DSH_CONTEXT__;
    const sessions = ctx && ctx.get ? ctx.get('sessions') : null;
    if (!sessions || typeof sessions.open !== 'function') return false;
    try {
      sessions.open(match[1]);
      store.update({ open: false });
      return true;
    } catch (_) {
      return false;
    }
  }

  async function handleAction(event) {
    const button = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
    if (!button) return;
    const C = global.InlineAIConstants;
    const A = global.InlineAIAnnotations;
    const language = currentLanguage();
    if (store.tab === 'annotations') {
      const batchId = button.closest('[data-batch-id]')?.dataset?.batchId;
      const batch = batchId ? store.annotationBatches[batchId] : null;
      if (!batch) return;
      const action = button.dataset.action;
      if (action === 'toggle-annotation') {
        store.toggleExpanded(batch.id);
      } else if (action === 'copy-annotation') {
        await copyText(A.buildAnnotationPrompt(batch, language), C.t('history.copied', null, language));
      } else if (action === 'delete-annotation-batch') {
        if (!window.confirm(C.t('history.annotationDeleteConfirm', null, language))) return;
        const batches = { ...store.annotationBatches };
        const active = { ...store.activeAnnotationBatches };
        delete batches[batch.id];
        Object.keys(active).forEach((key) => {
          if (active[key] === batch.id) delete active[key];
        });
        await persist({
          [C.STORAGE_KEYS.annotationBatches]: batches,
          [C.STORAGE_KEYS.activeAnnotationBatches]: active
        });
      }
      return;
    }
    const groupKey = button.closest('[data-term-key]')?.dataset?.termKey;
    const groups = buildGroupsForRender();
    const group = groups.find((item) => item.key === groupKey);
    if (!group) return;
    const action = button.dataset.action;
    if (action === 'toggle-expand') {
      store.toggleExpanded(group.key);
    } else if (action === 'copy-group') {
      await copyText(global.InlineAIHistoryView.groupToText(group, language), C.t('history.copied', null, language));
    } else if (action === 'delete-group') {
      if (!window.confirm(C.t('history.deleteConfirm', { term: group.term }, language))) return;
      const memories = { ...store.memories };
      group.memories.forEach((memory) => delete memories[memory.id]);
      store.expanded = store.expanded.filter((key) => key !== group.key);
      await persist({ [C.STORAGE_KEYS.memories]: memories });
    }
  }

  function buildGroupsForRender() {
    const view = global.InlineAIHistoryView;
    if (!view) return [];
    const doc = currentDocument();
    return view.filterGroups(view.buildGroups(store.memories), {
      query: store.query,
      scope: store.scope,
      activePageUrl: doc.url,
      activeHost: doc.host
    });
  }

  function buildAnnotationBatchesForRender() {
    const view = global.InlineAIHistoryView;
    const A = global.InlineAIAnnotations;
    const query = view.normalize(store.query).toLowerCase();
    return Object.values(store.annotationBatches)
      .map((batch) => A.normalizeBatch(batch))
      .filter((batch) => !query || view.annotationSearchText(batch, currentLanguage()).includes(query))
      .sort((left, right) => (right.updatedAt || right.createdAt) - (left.updatedAt || left.createdAt));
  }

  function renderListHtml() {
    const view = global.InlineAIHistoryView;
    const C = global.InlineAIConstants;
    const language = currentLanguage();
    if (!view) return '';
    if (store.tab === 'annotations') {
      const batches = buildAnnotationBatchesForRender();
      if (!batches.length) return `<p class="empty">${view.escapeHtml(C.t('history.annotationEmpty', null, language))}</p>`;
      return batches.map((batch) => view.renderAnnotationBatch(batch, {
        expanded: store.isExpanded(batch.id),
        language
      })).join('');
    }
    const groups = buildGroupsForRender();
    if (!groups.length) return `<p class="empty">${view.escapeHtml(C.t('history.empty', null, language))}</p>`;
    return groups.map((group) => view.renderGroup(group, {
      expanded: store.isExpanded(group.key),
      language
    })).join('');
  }

  var HistorySurface = function HistorySurface() {
    var [, force] = React.useState(0);
    React.useEffect(function () {
      return store.subscribe(function () { force(function (v) { return v + 1; }); });
    }, []);
    if (!store.open) return null;
    const C = global.InlineAIConstants;
    const language = currentLanguage();
    const t = (key, params) => C.t(key, params, language);
    const scopeChips = [
      ['all', t('history.filterAll')],
      ['currentPage', t('history.filterCurrentPage')],
      ['currentSite', t('history.filterCurrentSite')],
      ['global', t('history.filterGlobal')]
    ];
    return React.createElement('div', { className: 'look-here-history-surface', role: 'dialog', 'aria-label': t('history.title') },
      React.createElement('div', { className: 'look-here-history-header' },
        React.createElement('h3', null, t('history.title')),
        React.createElement('button', {
          type: 'button',
          className: 'look-here-history-close',
          'aria-label': t('content.close'),
          onClick: function () { store.update({ open: false }); }
        }, '×')
      ),
      React.createElement('div', { className: 'look-here-history-tabs' },
        ['explanations', 'annotations'].map(function (tab) {
          return React.createElement('button', {
            key: tab,
            type: 'button',
            className: 'look-here-history-tab' + (store.tab === tab ? ' active' : ''),
            onClick: function () { store.update({ tab, expanded: [] }); }
          }, t(tab === 'annotations' ? 'history.tabAnnotations' : 'history.tabExplanations'));
        })
      ),
      store.tab === 'explanations'
        ? React.createElement('div', { className: 'look-here-history-pills' },
            scopeChips.map(function ([value, label]) {
              return React.createElement('button', {
                key: value,
                type: 'button',
                className: 'look-here-history-pill' + (store.scope === value ? ' active' : ''),
                onClick: function () { store.update({ scope: value }); }
              }, label);
            })
          )
        : null,
      React.createElement('input', {
        className: 'look-here-history-search',
        type: 'search',
        placeholder: t(store.tab === 'annotations' ? 'history.annotationSearchPlaceholder' : 'history.searchPlaceholder'),
        value: store.query,
        onChange: function (event) { store.update({ query: event.target.value }); }
      }),
      store.status ? React.createElement('p', { className: 'look-here-history-status' }, store.status) : null,
      React.createElement('div', {
        className: 'look-here-history-list',
        onClick: handleAction,
        dangerouslySetInnerHTML: { __html: renderListHtml() }
      })
    );
  };

  var onboardingSteps = {
    zh: [
      '在会话中选中一段文字，出现圆点。',
      '短按圆点：立即解释选中内容。',
      '长按圆点约半秒：打开提问输入框。',
      '可以追问、重试，并把回答保存为记忆。',
      '批注会暂存到批注篮，可打开抽屉编辑。',
      '把批注篮拖入输入框，内容进入草稿（不会自动发送）。'
    ],
    en: [
      'Select text in the conversation to reveal the dot.',
      'Short-press the dot: explain the selection immediately.',
      'Long-press the dot (~0.5s): open the question composer.',
      'Follow up, retry, and save answers as memories.',
      'Annotations batch into the basket; open the drawer to edit.',
      'Drag the basket into the composer: the content enters the draft (never auto-sent).'
    ]
  };

  var OnboardingSurface = function OnboardingSurface() {
    var [, force] = React.useState(0);
    React.useEffect(function () {
      return store.subscribe(function () { force(function (v) { return v + 1; }); });
    }, []);
    if (!store.onboardingOpen) return null;
    const steps = onboardingSteps[currentLanguage() === 'en' ? 'en' : 'zh'];
    return React.createElement('div', { className: 'look-here-history-surface look-here-onboarding', role: 'dialog' },
      React.createElement('div', { className: 'look-here-history-header' },
        React.createElement('h3', null, '喏这里'),
        React.createElement('button', {
          type: 'button',
          className: 'look-here-history-close',
          onClick: function () { store.update({ onboardingOpen: false }); }
        }, '×')
      ),
      React.createElement('ol', { className: 'look-here-onboarding-steps' },
        steps.map(function (step, index) {
          return React.createElement('li', { key: index }, step);
        })
      )
    );
  };

  var installStyles = function () {
    const css = [
      '.look-here-history-surface{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);width:min(680px,calc(100vw - 32px));max-height:min(80vh,760px);display:flex;flex-direction:column;gap:10px;padding:16px;border-radius:14px;background:#fff;color:#1f2937;box-shadow:0 24px 64px rgba(15,23,42,.25);z-index:2147483000;pointer-events:auto;font:14px/1.5 ui-sans-serif,system-ui,sans-serif;overflow:hidden}',
      '.look-here-history-header{display:flex;align-items:center;justify-content:space-between}',
      '.look-here-history-header h3{margin:0;font-size:16px}',
      '.look-here-history-close{border:0;background:transparent;font-size:20px;cursor:pointer;color:inherit;padding:0 4px}',
      '.look-here-history-tabs{display:flex;gap:8px}',
      '.look-here-history-tab,.look-here-history-pill{padding:5px 12px;border-radius:999px;border:1px solid rgba(31,41,55,.16);background:transparent;cursor:pointer;font:inherit;color:inherit}',
      '.look-here-history-tab.active,.look-here-history-pill.active{background:#2563eb;border-color:#2563eb;color:#fff}',
      '.look-here-history-pills{display:flex;gap:8px;flex-wrap:wrap}',
      '.look-here-history-search{padding:7px 10px;border-radius:10px;border:1px solid rgba(31,41,55,.16);font:inherit}',
      '.look-here-history-status{margin:0;color:#1d4ed8;font-size:13px}',
      '.look-here-history-list{overflow:auto;flex:1;min-height:0}',
      '.look-here-history-list .memory{border:1px solid rgba(31,41,55,.14);border-radius:10px;margin-bottom:8px;padding:8px 12px}',
      '.look-here-history-list .memory-toggle{display:flex;width:100%;justify-content:space-between;align-items:center;border:0;background:transparent;font:inherit;cursor:pointer;text-align:left;color:inherit;gap:8px}',
      '.look-here-history-list .term{font-size:14px}',
      '.look-here-history-list .summary-text{display:block;opacity:.65;font-size:12px}',
      '.look-here-history-list .meta{display:flex;gap:10px;flex-wrap:wrap;opacity:.6;font-size:12px;margin:4px 0 0}',
      '.look-here-history-list .caret{transform:rotate(0deg);transition:transform .15s ease}',
      '.look-here-history-list .memory.expanded .caret{transform:rotate(180deg)}',
      '.look-here-history-list .memory-body{margin-top:8px;border-top:1px solid rgba(31,41,55,.1);padding-top:8px}',
      '.look-here-history-list .answer-card{margin-bottom:8px}',
      '.look-here-history-list .answer-card h3{margin:0 0 2px;font-size:13px}',
      '.look-here-history-list .answer-content{font-size:13px}',
      '.look-here-history-list .answer-content p{margin:4px 0}',
      '.look-here-history-list .answer-content pre{background:#f6f8fb;border-radius:8px;padding:8px;overflow:auto}',
      '.look-here-history-list .followup{border-left:3px solid rgba(37,99,235,.4);padding-left:8px;margin:6px 0}',
      '.look-here-history-list .annotation-item{margin-bottom:8px}',
      '.look-here-history-list .annotation-item blockquote{margin:4px 0;border-left:3px solid rgba(37,99,235,.4);padding-left:8px;opacity:.8}',
      '.look-here-history-list .card-actions{display:flex;gap:8px;margin-top:6px}',
      '.look-here-history-list .button{padding:4px 10px;border-radius:8px;border:1px solid rgba(31,41,55,.16);background:transparent;font:inherit;font-size:12px;cursor:pointer;color:inherit}',
      '.look-here-history-list .button.danger{color:#b42318;border-color:rgba(180,35,24,.35)}',
      '.look-here-history-list .empty{opacity:.6}',
      '.look-here-onboarding-steps{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:8px}',
      '.look-here-onboarding{width:min(520px,calc(100vw - 32px))}'
    ].join('\n');
    const tag = document.createElement('style');
    tag.textContent = css;
    document.head.appendChild(tag);
    return function () { tag.remove(); };
  };

  global.DshHistorySurface = Object.freeze({
    open(tab) {
      store.update({ open: true, tab: tab === 'annotations' ? 'annotations' : 'explanations' });
      store.refresh();
    },
    close() {
      store.update({ open: false });
    },
    openOnboarding() {
      store.update({ onboardingOpen: true });
    },
    register(slots, ctx) {
      if (ctx && ctx.effect) {
        ctx.effect(installStyles, 'look-here: history surface styles');
        ctx.effect(function () {
          const storage = platformStorage();
          if (!storage) return;
          const unsubscribe = storage.onChanged(function () {
            if (store.open) store.refresh();
          });
          return unsubscribe;
        }, 'look-here: history storage sync');
      }
      slots.inject('shell.overlay', () => slots.register(
        { name: 'shell.overlay', id: 'look-here-history', order: 200 },
        HistorySurface,
      ));
      slots.inject('shell.overlay', () => slots.register(
        { name: 'shell.overlay', id: 'look-here-onboarding', order: 201 },
        OnboardingSurface,
      ));
    }
  });
})(globalThis);
