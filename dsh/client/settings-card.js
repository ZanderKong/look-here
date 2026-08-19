var React = require('react');

var LOOK_HERE_SETTINGS_LOCALE_NS = 'settings.lookHere';

var lookHereSettingsLocales = {
  zh: {
    cardTitle: '喏这里',
    cardDescription: '划词解释、追问、保存记忆与批注。设置项继承 Chrome 版语义。',
    expand: '展开设置',
    collapse: '收起设置',
    unsaved: '未保存',
    discard: '取消',
    save: '保存',
    saving: '保存中…',
    saveFailed: '保存失败',
    modelLabel: '回答模型',
    modelHint: 'Quick Explain 使用的模型；留空则跟随当前会话。',
    modelFollowSession: '跟随当前会话',
    modelLoading: '模型列表加载中…',
    modelListFailed: '模型列表获取失败（可手动输入模型 ID）',
    modelManualPlaceholder: '手动输入模型 ID',
    languageLabel: '语言',
    languageHint: '界面与默认解释提示的语言。',
    promptLabel: '默认解释 Prompt',
    promptHint: '随语言自动生成（与 Chrome 版一致）。',
    contextLabel: '附带页面上下文',
    contextHint: '解释时附带选中词周围的上下文。',
    priorityLabel: '划词手势',
    priorityExplanationFirst: '提问优先（短按直接解释 · 长按自定义提问）',
    priorityAnnotationFirst: '批注优先（短按自定义提问或批注 · 长按快速解释）',
    priorityHint: '点击选区圆点的短按与长按行为。',
    themeLabel: '主题色',
    themeHint: '高亮与圆点的主题色。',
    helpLabel: '帮助',
    helpText: '选中会话文字：短按圆点解释、长按提问；可追问并保存；批注可暂存到批注篮并拖入输入框（不会自动发送）。'
  },
  en: {
    cardTitle: 'Look Here',
    cardDescription: 'Selection explanations, follow-ups, saved memories and annotations. Settings keep the Chrome version semantics.',
    expand: 'Expand settings',
    collapse: 'Collapse settings',
    unsaved: 'Unsaved',
    discard: 'Discard',
    save: 'Save',
    saving: 'Saving…',
    saveFailed: 'Save failed',
    modelLabel: 'Answer model',
    modelHint: 'Model used for Quick Explain; leave empty to follow the current session.',
    modelFollowSession: 'Follow the current session',
    modelLoading: 'Loading models…',
    modelListFailed: 'Model list unavailable (you can type a model id)',
    modelManualPlaceholder: 'Type a model id',
    languageLabel: 'Language',
    languageHint: 'Language of the UI and the default explanation prompt.',
    promptLabel: 'Default explanation prompt',
    promptHint: 'Derived from the language (same as the Chrome version).',
    contextLabel: 'Include page context',
    contextHint: 'Send the surrounding context of the selected term with each explanation.',
    priorityLabel: 'Selection gesture',
    priorityExplanationFirst: 'Question first (short press explains · long press custom ask)',
    priorityAnnotationFirst: 'Annotation first (short press custom ask or annotate · long press explains)',
    priorityHint: 'What the selection dot does on short and long press.',
    themeLabel: 'Theme color',
    themeHint: 'Theme color of highlights and the selection dot.',
    helpLabel: 'Help',
    helpText: 'Select conversation text: short-press the dot to explain, long-press to ask. Follow up and save answers; annotations batch into the basket and drop into the composer without auto-sending.'
  }
};

function lookHereDefaultQuestionFor(language) {
  var C = globalThis.InlineAIConstants;
  return C ? C.getDefaultQuestion(language || 'auto') : '';
}

function lookHereMirrorSettings(value) {
  return {
    language: value.language,
    defaultQuestion: value.defaultQuestion,
    includePageContext: value.includePageContext,
    selectionActionPriority: value.selectionActionPriority,
    highlightColor: value.highlightColor
  };
}

function lookHereThemePresets() {
  var C = globalThis.InlineAIConstants;
  return (C && C.THEME_COLORS) || [];
}

function registerSettingsCard(ctx) {
  var scope = null;
  if (ctx && ctx.settingsScope) {
    try {
      scope = ctx.settingsScope.bind({ namespace: 'look-here' });
    } catch (_) {
      scope = null;
    }
  }

  var store = {
    getSnapshot: function () {
      if (!scope) return { status: 'unavailable', value: null };
      return scope.getSnapshot();
    },
    subscribe: function (listener) {
      if (!scope) return function () {};
      return scope.subscribe(listener);
    }
  };

  var controller = {
    setField: function (field, value) {
      if (!scope) return Promise.resolve();
      return scope.set(field, value).catch(function () {});
    },
    mirror: function (value) {
      var C = globalThis.InlineAIConstants;
      var adapter = globalThis.DshStorageAdapter;
      if (!C || !adapter || !value) return;
      adapter.set({ [C.STORAGE_KEYS.settings]: lookHereMirrorSettings(value) });
    },
    inject: function () {
      return { hooks: { lookHereCard: store } };
    }
  };

  var field = function (props, label, hint, control) {
    return React.createElement('div', { className: 'look-here-field' },
      React.createElement('label', { className: 'look-here-field-label' }, label),
      control,
      hint ? React.createElement('p', { className: 'look-here-field-hint' }, hint) : null
    );
  };

  var SettingsCard = function SettingsCard(props) {
    var t = props.t || function (key) { return key; };
    var snapshot = props.useLookHereCard(function (s) { return s; });
    var resolved = snapshot && snapshot.value;
    var [open, setOpen] = React.useState(false);
    var [draft, setDraft] = React.useState(null);
    var [saved, setSaved] = React.useState(null);
    var [saving, setSaving] = React.useState(false);
    var [failed, setFailed] = React.useState(false);
    var [modelCatalog, setModelCatalog] = React.useState(null);
    var [providerModels, setProviderModels] = React.useState(null);
    React.useEffect(function () {
      if (resolved) {
        setDraft(Object.assign({}, resolved));
        setSaved(Object.assign({}, resolved));
      }
    }, [resolved]);
    React.useEffect(function () {
      if (!open) return;
      var client = globalThis.QuickExplainClient;
      if (!client) return;
      client.call('quick/models', {}).then(function (result) {
        if (result && result.ok && result.value && Array.isArray(result.value.providers)) {
          setModelCatalog(result.value);
        }
      }).catch(function () {
        setModelCatalog({ providers: [] });
      });
    }, [open]);
    React.useEffect(function () {
      var provider = draft && draft.modelProvider;
      if (!open || !provider) {
        setProviderModels(null);
        return;
      }
      setProviderModels(null);
      var client = globalThis.QuickExplainClient;
      if (!client) return;
      client.call('quick/models', { provider }).then(function (result) {
        if (result && result.ok && result.value && Array.isArray(result.value.models)) {
          setProviderModels(result.value.models);
        } else {
          setProviderModels([]);
        }
      }).catch(function () {
        setProviderModels([]);
      });
    }, [open, draft && draft.modelProvider]);

    var dirty = Boolean(draft && saved && JSON.stringify(draft) !== JSON.stringify(saved));
    var presets = lookHereThemePresets();
    var update = function (nextField, nextValue) {
      var next = Object.assign({}, draft, { [nextField]: nextValue });
      if (nextField === 'language') {
        next.defaultQuestion = lookHereDefaultQuestionFor(nextValue);
      }
      setDraft(next);
      setFailed(false);
    };
    var save = function () {
      if (!draft || !saved || saving) return;
      setSaving(true);
      var pending = [];
      Object.keys(draft).forEach(function (key) {
        if (JSON.stringify(draft[key]) !== JSON.stringify(saved[key])) {
          pending.push(controller.setField(key, draft[key]));
        }
      });
      controller.mirror(draft);
      Promise.all(pending).then(function () {
        setSaved(Object.assign({}, draft));
        setSaving(false);
        setFailed(false);
      }).catch(function () {
        setSaving(false);
        setFailed(true);
      });
    };
    var discard = function () {
      setDraft(Object.assign({}, saved));
      setFailed(false);
    };

    var header = React.createElement('button', {
      type: 'button',
      className: 'look-here-card-header',
      'aria-expanded': open,
      'aria-label': t(open ? 'collapse' : 'expand') + ': ' + t('cardTitle'),
      onClick: function () { setOpen(!open); }
    },
      React.createElement('span', { className: 'look-here-card-head-text' },
        React.createElement('span', { className: 'look-here-card-name' }, t('cardTitle')),
        React.createElement('span', { className: 'look-here-card-desc' }, t('cardDescription'))
      ),
      dirty ? React.createElement('span', { className: 'look-here-card-unsaved' }, t('unsaved')) : null,
      React.createElement('span', { className: 'look-here-card-chevron' + (open ? ' look-here-chevron-open' : '') }, '▾')
    );

    if (!draft) {
      return React.createElement('div', { className: 'look-here-settings-card' }, header);
    }

    var body = React.createElement('div', { className: 'look-here-card-body' },
      field(props, t('modelLabel'), t('modelHint'),
        React.createElement('div', { className: 'look-here-model-row' },
          React.createElement('select', {
            className: 'look-here-select',
            value: draft.modelProvider || '',
            onChange: function (event) { update('modelProvider', event.target.value); }
          },
            React.createElement('option', { value: '' }, t('modelFollowSession')),
            ((modelCatalog && modelCatalog.providers) || []).map(function (item) {
              return React.createElement('option', { key: item.id, value: item.id }, item.name || item.id);
            })
          ),
          draft.modelProvider
            ? (providerModels && providerModels.length
                ? React.createElement('select', {
                    className: 'look-here-select',
                    value: draft.model || '',
                    onChange: function (event) { update('model', event.target.value); }
                  },
                    React.createElement('option', { value: '' }, t('modelFollowSession')),
                    providerModels.map(function (item) {
                      return React.createElement('option', { key: item.id, value: item.id }, item.name || item.id);
                    })
                  )
                : (providerModels === null
                    ? React.createElement('p', { className: 'look-here-field-hint' }, t('modelLoading'))
                    : React.createElement('input', {
                        className: 'look-here-input',
                        type: 'text',
                        value: draft.model || '',
                        placeholder: t('modelManualPlaceholder'),
                        onChange: function (event) { update('model', event.target.value.trim()); }
                      })))
            : null
        )
      ),
      field(props, t('priorityLabel'), t('priorityHint'),
        React.createElement('div', { className: 'look-here-radio-group' },
          React.createElement('label', { className: 'look-here-radio' },
            React.createElement('input', {
              type: 'radio',
              name: 'look-here-priority',
              checked: draft.selectionActionPriority === 'explanationFirst',
              onChange: function () { update('selectionActionPriority', 'explanationFirst'); }
            }),
            ' ' + t('priorityExplanationFirst')
          ),
          React.createElement('label', { className: 'look-here-radio' },
            React.createElement('input', {
              type: 'radio',
              name: 'look-here-priority',
              checked: draft.selectionActionPriority === 'annotationFirst',
              onChange: function () { update('selectionActionPriority', 'annotationFirst'); }
            }),
            ' ' + t('priorityAnnotationFirst')
          )
        )
      ),
      field(props, t('languageLabel'), t('languageHint'),
        React.createElement('select', {
          className: 'look-here-select',
          value: draft.language,
          onChange: function (event) { update('language', event.target.value); }
        },
          React.createElement('option', { value: 'auto' }, 'auto'),
          React.createElement('option', { value: 'zh' }, '中文'),
          React.createElement('option', { value: 'en' }, 'English')
        )
      ),
      field(props, t('promptLabel'), t('promptHint'),
        React.createElement('input', {
          className: 'look-here-input',
          type: 'text',
          value: draft.defaultQuestion,
          onChange: function () {
            setDraft(Object.assign({}, draft, { defaultQuestion: lookHereDefaultQuestionFor(draft.language) }));
          }
        })
      ),
      field(props, t('contextLabel'), t('contextHint'),
        React.createElement('label', { className: 'look-here-checkbox' },
          React.createElement('input', {
            type: 'checkbox',
            checked: !!draft.includePageContext,
            onChange: function (event) { update('includePageContext', event.target.checked); }
          }),
          ' ' + t('contextLabel')
        )
      ),
      field(props, t('themeLabel'), t('themeHint'),
        React.createElement('div', { className: 'look-here-swatches' },
          presets.map(function (preset) {
            return React.createElement('button', {
              key: preset.value,
              type: 'button',
              className: 'look-here-swatch' + (draft.highlightColor === preset.value ? ' look-here-swatch-active' : ''),
              style: { background: preset.value },
              'aria-label': preset.value,
              onClick: function () { update('highlightColor', preset.value); }
            });
          })
        )
      ),
      React.createElement('div', { className: 'look-here-help' },
        React.createElement('strong', null, t('helpLabel') + '：'),
        ' ' + t('helpText')
      ),
      React.createElement('div', { className: 'look-here-card-footer' },
        failed ? React.createElement('p', { className: 'look-here-card-failed', role: 'status' }, t('saveFailed')) : null,
        React.createElement('button', {
          type: 'button',
          className: 'look-here-card-discard',
          disabled: !dirty || saving,
          onClick: discard
        }, t('discard')),
        React.createElement('button', {
          type: 'button',
          className: 'look-here-card-save',
          disabled: !dirty || saving,
          onClick: save
        }, t(saving ? 'saving' : 'save'))
      )
    );

    return React.createElement('div', { className: 'look-here-settings-card' + (open ? ' look-here-card-open' : '') },
      header,
      open ? body : null
    );
  };

  var css = [
    '.look-here-settings-card{border:1px solid rgba(127,127,127,.22);border-radius:12px;background:transparent;overflow:hidden;font-size:13px}',
    '.look-here-card-header{display:flex;width:100%;align-items:center;gap:10px;padding:12px 14px;border:0;background:transparent;font:inherit;color:inherit;cursor:pointer;text-align:left}',
    '.look-here-card-header:hover{background:rgba(127,127,127,.06)}',
    '.look-here-card-head-text{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}',
    '.look-here-card-name{font-size:14px;font-weight:600}',
    '.look-here-card-desc{opacity:.65;font-size:12px}',
    '.look-here-card-unsaved{padding:2px 8px;border-radius:999px;background:rgba(245,158,11,.16);color:#b45309;font-size:11px;flex:none}',
    '.look-here-card-chevron{flex:none;transition:transform .15s ease;opacity:.6}',
    '.look-here-card-chevron.look-here-chevron-open{transform:rotate(180deg)}',
    '.look-here-card-body{display:flex;flex-direction:column;gap:14px;padding:4px 14px 14px;border-top:1px solid rgba(127,127,127,.14)}',
    '.look-here-field{display:flex;flex-direction:column;gap:6px}',
    '.look-here-field-label{font-weight:600;font-size:12px}',
    '.look-here-field-hint{margin:0;opacity:.6;font-size:12px}',
    '.look-here-select,.look-here-input{max-width:420px;padding:6px 8px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;font:inherit;color:inherit}',
    '.look-here-model-row{display:flex;flex-direction:column;gap:6px}',
    '.look-here-checkbox,.look-here-radio{display:inline-flex;align-items:center;gap:6px;max-width:460px}',
    '.look-here-radio-group{display:flex;flex-direction:column;gap:6px}',
    '.look-here-swatches{display:flex;gap:8px}',
    '.look-here-swatch{width:26px;height:26px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0}',
    '.look-here-swatch-active{outline:2px solid rgba(127,127,127,.6);outline-offset:2px}',
    '.look-here-actions{display:flex;gap:8px;flex-wrap:wrap}',
    '.look-here-button{padding:6px 12px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;font:inherit;cursor:pointer;color:inherit;white-space:nowrap}',
    '.look-here-help{opacity:.75;font-size:12px;max-width:560px}',
    '.look-here-card-footer{display:flex;align-items:center;justify-content:flex-end;gap:8px}',
    '.look-here-card-failed{margin:0;color:#b42318;font-size:12px}',
    '.look-here-card-discard,.look-here-card-save{padding:6px 14px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;font:inherit;font-size:13px;cursor:pointer;color:inherit;white-space:nowrap}',
    '.look-here-card-save{background:#2563eb;border-color:#2563eb;color:#fff}',
    '.look-here-card-discard:disabled,.look-here-card-save:disabled{opacity:.45;cursor:default}'
  ].join('\n');

  var installStyles = function () {
    var tag = document.createElement('style');
    tag.textContent = css;
    document.head.appendChild(tag);
    return function () { tag.remove(); };
  };

  return {
    localeNs: LOOK_HERE_SETTINGS_LOCALE_NS,
    locales: lookHereSettingsLocales,
    controller,
    register: function (slots) {
      if (ctx && ctx.effect) {
        ctx.effect(installStyles, 'look-here: settings card styles');
      }
      slots.inject('settings.plugin.item', function* () {
        yield slots.register({
          name: 'settings.plugin.item',
          key: 'look-here',
          locale: LOOK_HERE_SETTINGS_LOCALE_NS,
          inject: function () { return controller.inject(); }
        }, SettingsCard);
      });
    }
  };
}

var lookHereSettingsCardModule = { registerSettingsCard, lookHereMirrorSettings, lookHereDefaultQuestionFor };
if (typeof exports !== 'undefined') {
  exports.lookHereSettingsCardModule = lookHereSettingsCardModule;
}
