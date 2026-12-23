// Styles for the button and the bar. They live inside a shadow root, so Gmail's CSS
// can't reach them and they can't leak into Gmail.
(() => {
  const D = (globalThis.Draftline ??= {});
  const sheet = new CSSStyleSheet();

  sheet.replaceSync(`
  :host { all: initial; display: block; position: relative; z-index: 20; pointer-events: auto; }
  *, *::before, *::after { box-sizing: border-box; }
  [hidden] { display: none !important; }

  .themed {
    --surface: #ffffff;
    --sunken: #f1f3f8;
    --line: rgba(22, 27, 45, .14);
    --ink: #161b2d;
    --ink-2: #444b63;
    --ink-3: #646b81;
    --accent: #2b47c9;
    --accent-hover: #2139a9;
    --accent-ink: #ffffff;
    --accent-soft: #edf0fd;
    --danger: #a82a1f;
    --warn: #744b00;
    --ease: cubic-bezier(.2, 0, 0, 1);
    color-scheme: light;
    font: 400 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    letter-spacing: normal;
    text-align: start;
    -webkit-font-smoothing: antialiased;
  }
  .themed[data-theme="dark"] {
    --surface: #23262f;
    --sunken: #2e323d;
    --line: rgba(255, 255, 255, .14);
    --ink: #edeff6;
    --ink-2: #c2c7d6;
    --ink-3: #989eb2;
    --accent: #a3b4ff;
    --accent-hover: #bbc8ff;
    --accent-ink: #10173c;
    --accent-soft: rgba(163, 180, 255, .16);
    --danger: #ffb3a8;
    --warn: #f0c870;
    color-scheme: dark;
  }

  button, textarea { font: inherit; color: inherit; margin: 0; letter-spacing: inherit; }
  button { display: inline-flex; align-items: center; justify-content: center; flex: none; cursor: pointer; -webkit-tap-highlight-color: transparent; }
  button:active { scale: .96; }
  svg { display: block; flex: none; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

  .pill {
    gap: 6px; height: 28px; margin: 2px 0 6px; padding: 0 11px 0 7px;
    border: 1px solid var(--line); border-radius: 14px; background: var(--surface); color: var(--ink-2);
    font-weight: 500;
    transition: background-color .15s var(--ease), color .15s var(--ease), scale .15s ease-out;
  }

  .bar {
    max-width: 560px; margin: 2px 0 8px; padding: 4px;
    border: 1px solid var(--line); border-radius: 12px; background: var(--surface); color: var(--ink);
    box-shadow: 0 1px 2px rgba(14, 18, 36, .06), 0 4px 16px rgba(14, 18, 36, .08);
    transition: border-color .15s var(--ease);
  }
  .bar:focus-within, .bar[data-busy] { border-color: var(--accent); }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
  .main { display: flex; flex: 1 1 210px; align-items: center; gap: 2px; min-width: 0; }
  .main > .mark { margin: 0 4px 0 5px; }
  .actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 2px; margin-inline-start: auto; }

  .ask {
    flex: 1; min-width: 0; height: 30px; max-height: 92px; padding: 6px 4px; resize: none;
    border: 0; background: transparent; color: var(--ink); font-size: 13.5px; line-height: 18px;
    overflow-y: auto; field-sizing: content;
  }
  .ask:focus { outline: 0; }
  .ask::placeholder { color: var(--ink-3); opacity: 1; }
  .ask:placeholder-shown { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .ask[readonly] { color: var(--ink-3); }
  .setup { flex: 1; min-width: 0; padding: 0 4px; color: var(--ink-2); }

  .square, .text, .chip, .go { height: 30px; border: 0; border-radius: 8px; background: transparent; }
  .square { width: 30px; padding: 0; color: var(--ink-3); transition: background-color .12s var(--ease), color .12s var(--ease); }
  .text { gap: 5px; padding: 0 8px; color: var(--ink-2); font-weight: 500; transition: background-color .12s var(--ease); }
  .chip { gap: 4px; height: 24px; margin: 0 2px; padding: 0 8px; border-radius: 12px; border: 1px solid var(--line); color: var(--ink-3); font-size: 12px; white-space: nowrap; }
  .chip[aria-pressed="true"] { border-color: transparent; background: var(--accent-soft); color: var(--accent); }
  .chip[aria-pressed="false"] svg { display: none; }
  .go { width: 30px; padding: 0; background: var(--accent); color: var(--accent-ink); transition: background-color .15s var(--ease), scale .15s ease-out; }
  .go.wide { width: auto; padding: 0 12px; font-weight: 500; }
  .go:disabled { opacity: .4; cursor: default; }
  .stop { background: var(--sunken); color: var(--ink); }

  .refine { display: flex; flex-wrap: wrap; gap: 4px; padding: 4px 4px 2px 33px; }
  .refine .chip { margin: 0; color: var(--ink-2); transition: background-color .12s var(--ease), scale .15s ease-out; }

  .line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; padding: 6px 8px 3px 33px; font-size: 12.5px; overflow-wrap: anywhere; }
  .line:empty { padding-block: 0; }
  .line[data-kind="bad"] { color: var(--danger); }
  .line[data-kind="warn"] { color: var(--warn); }
  .link { padding: 0; border: 0; background: none; font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }

  @media (hover: hover) {
    .pill:hover { background: var(--sunken); color: var(--ink); }
    .square:hover, .text:hover { background: var(--sunken); color: var(--ink); }
    .refine .chip:hover { background: var(--sunken); color: var(--ink); }
    .go:not(:disabled):hover { background: var(--accent-hover); }
  }
  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; scale: none !important; }
  }
  `);

  D.styles = sheet;
})();
