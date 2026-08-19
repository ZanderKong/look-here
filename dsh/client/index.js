exports.inject = ['settingsScope'];

exports.apply = function apply(ctx) {
  if (!ctx) return;
  globalThis.__LOOK_HERE_DSH_CONTEXT__ = ctx;
  const slots = ctx.get ? ctx.get('slots') : undefined;
  if (slots === undefined) return;
  const settingsCard = lookHereSettingsCardModule.registerSettingsCard(ctx);
  if (ctx.get && typeof ctx.get('locale')?.register === 'function') {
    ctx.get('locale').register(settingsCard.localeNs, {
      zh: settingsCard.locales.zh,
      en: settingsCard.locales.en
    });
  }
  settingsCard.register(slots);
  const historySurface = globalThis.DshHistorySurface;
  if (historySurface) {
    historySurface.register(slots, ctx);
  }
  slots.inject('shell.overlay', () => slots.register(
    { name: 'shell.overlay', id: 'look-here-overlay-root', order: 100 },
    LookHereOverlayRoot,
  ));
  console.log('[look-here] DSH client module loaded');
};
