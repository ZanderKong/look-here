(function exposeDshDom(global) {
  global.DshDom = Object.freeze({
    anchorRowSelector: "[data-chat-anchor-key]",
    ignoredSelectionSelector: "textarea, input, select, [contenteditable='true'], [contenteditable='']",
    composerSeatSelector: "[data-composer-seat]",
    composerCandidates: [
      "[data-composer-seat]",
      "[data-composer-card]"
    ]
  });
})(globalThis);
