// Puts "Write for me" on every message being written, and tidies up after it.
(() => {
  const D = globalThis.Draftline;
  const { el } = D.ui;
  const gmail = D.gmail;
  const HOST = "data-draftline";
  const instances = new Map(); // editor → { host, bar }
  let lastEditor = null;
  let scanQueued = false;

  // A previous copy of the extension (before a reload or update) may still be running here.
  try {
    D.retire?.();
  } catch {
    // It was too far gone to clean up after itself.
  }
  document.querySelectorAll(`[${HOST}]`).forEach((node) => node.remove());

  function attach(editor) {
    const host = el("div", { [HOST]: "" });
    const shadow = host.attachShadow({ mode: "open" });
    shadow.adoptedStyleSheets = [D.styles];

    // Keep our clicks and typing away from Gmail's handlers.
    for (const type of ["click", "dblclick", "mousedown", "mouseup", "pointerdown", "pointerup", "focusin", "focusout", "input", "beforeinput", "paste", "copy", "cut", "wheel", "contextmenu"]) {
      host.addEventListener(type, (event) => event.stopPropagation());
    }

    const bar = D.createBar({ host, shadow, editor, adapter: gmail.adapter(editor) });
    const anchor = gmail.mount(editor, host);
    if (D.keys) D.keys.handlers.set(host, bar.onKey);
    shadow.addEventListener("keydown", (event) => {
      event.stopPropagation();
      bar.onKey(event);
    });
    instances.set(editor, { host, bar, anchor });
  }

  function detach(editor) {
    const { host, bar } = instances.get(editor);
    bar.destroy();
    host.remove();
    instances.delete(editor);
  }

  // Once the extension is reloaded this script is cut off; step aside quietly.
  function retire() {
    observer.disconnect();
    D.keys?.retire?.();
    for (const editor of [...instances.keys()]) detach(editor);
  }

  function scan() {
    scanQueued = false;
    if (!chrome.runtime?.id) {
      retire();
      return;
    }
    for (const [editor, { host, anchor }] of instances) {
      if (!editor.isConnected || !editor.matches(gmail.editorSelector) || !host.isConnected || host.parentNode !== anchor.parentNode) detach(editor);
    }
    for (const editor of document.querySelectorAll(gmail.editorSelector)) {
      if (instances.has(editor) || !gmail.isVisible(editor) || editor.closest(`[${HOST}]`)) continue;
      // Gmail's settings pages use the same editor for signatures and canned replies.
      if (/^#settings/.test(location.hash) && !editor.closest('.AD, [role="dialog"], .M9')) continue;
      attach(editor);
    }
  }

  function scheduleScan() {
    if (!scanQueued) {
      scanQueued = true;
      requestAnimationFrame(scan);
    }
  }

  const observer = new MutationObserver((records) => {
    const relevant = records.some(({ type, target, attributeName, addedNodes, removedNodes }) => {
      if (type === "attributes") {
        if (attributeName !== "class" && attributeName !== "style") return true;
        return target.matches(`${gmail.editorSelector}, .M9, .AD, [role="dialog"]`);
      }
      if (target instanceof Element && target.closest(gmail.editorSelector)) return false;
      return [...addedNodes, ...removedNodes].some((node) => node instanceof Element && !node.hasAttribute(HOST));
    });
    if (relevant) scheduleScan();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["contenteditable", "hidden", "aria-hidden", "class", "style"],
  });

  document.addEventListener("focusin", (event) => {
    if (event.target.matches?.(gmail.editorSelector)) {
      lastEditor = event.target;
      scheduleScan();
    }
  });

  // The keyboard shortcut: open on the message being written, or the most recent one.
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type !== "open") return;
    scan();
    const visible = [...instances.keys()].filter(gmail.isVisible);
    const editor = visible.find((item) => item.contains(document.activeElement))
      ?? (visible.includes(lastEditor) ? lastEditor : visible.at(-1));
    instances.get(editor)?.bar.open();
  });

  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    for (const { bar } of instances.values()) bar.retheme();
  });
  D.retire = retire;
  scheduleScan();
})();
