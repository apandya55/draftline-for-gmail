// Loaded before Gmail's own scripts. Keys typed into Draftline must never reach Gmail,
// where "e" archives the thread and Ctrl/⌘+Enter sends the message.
(() => {
  const D = (globalThis.Draftline ??= {});
  if (D.keys) return;
  const handlers = new WeakMap(); // Draftline host element → keydown handler
  const controller = new AbortController();
  D.keys = { handlers, retire: () => controller.abort() };

  for (const type of ["keydown", "keypress", "keyup"]) {
    window.addEventListener(type, (event) => {
      // After an extension reload, an old listener in the retired world must step aside
      // instead of swallowing keys meant for the new instance.
      if (!chrome.runtime?.id) {
        controller.abort();
        return;
      }
      const host = event.composedPath().find((node) => node instanceof Element && node.hasAttribute("data-draftline"));
      if (!host) return;
      // Typing still works: this stops other listeners, not the browser's default action.
      event.stopImmediatePropagation();
      if (type === "keydown") handlers.get(host)?.(event);
    }, { capture: true, signal: controller.signal });
  }
})();
