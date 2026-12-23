// "Write for me": a small button on the message and a one-line bar. The draft goes straight
// into the email as it arrives. This file knows nothing about Gmail's markup; an adapter
// reads the message and writes into it, and the background worker talks to the model.
(() => {
  const D = (globalThis.Draftline ??= {});
  const { el, icon, mark, isDark } = D.ui;
  const NEEDS_SETTINGS = new Set(["setup", "key", "billing", "model", "access", "address"]);
  const SETTLE_MS = 350;
  const POLISH = "Turn what I've typed into a clear email. Keep my meaning and my facts.";
  const REPLY = "Write a short reply to the latest message. I haven't decided anything yet, so don't accept, decline or promise anything for me. Leave a [blank] where my answer goes.";
  const CHANGES = [["Shorter", "Make it shorter."], ["More formal", "Make it more formal."], ["Friendlier", "Make it warmer and friendlier."]];
  const undoKeys = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘Z" : "Ctrl+Z";

  const orphaned = () => ({ code: "reload", text: "Draftline was updated. Reload this tab to keep using it." });

  D.createBar = ({ host, shadow, editor, adapter }) => {
    let conn = null; // what the background says: is a model connected, and the writing preferences
    let context = null;
    let job = null; // the draft being written now
    let pending = false; // Enter was pressed before the background answered
    let last = null; // the last request, for "Try again"
    let useThread = null; // null until the person says otherwise for this message
    let note = null; // the line under the bar: { text, kind, code, retry, blank }
    let frame = 0;
    let shown; // the note currently on screen
    const history = []; // one entry per draft put into the message, for Undo

    // Page scripts can reach into the shadow root, so only real input may spend money or edit mail.
    function button(props, onClick, ...children) {
      const node = el("button", { type: "button", ...props }, ...children);
      node.addEventListener("click", (event) => {
        // Write and Stop share a spot. Ignoring a press right after they swap means a double
        // click can't cancel the draft it just started.
        const swapped = node.dataset.since;
        if (event.isTrusted && !(swapped && performance.now() - swapped < SETTLE_MS)) onClick();
      });
      return node;
    }
    const square = (label, name, onClick) => button({ class: "square", "aria-label": label, title: label }, onClick, icon(name, 15));

    const pill = button({ class: "pill themed", title: "Write for me (Alt+Shift+D)", "aria-expanded": "false" },
      () => open(), mark(15), el("span", {}, "Write for me"));
    const input = el("textarea", { class: "ask", rows: 1, maxlength: D.limits.prompt, dir: "auto", "aria-label": "What should the email say?" });
    const setupText = el("span", { class: "setup" }, "Add your API key to start");
    const setupButton = button({ class: "go wide" }, openSettings, "Set up");
    const threadChip = button({ class: "chip" }, () => {
      useThread = !threadOn();
      render();
      input.focus();
    }, icon("check", 13), el("span", {}, "Thread"));
    const undoButton = button({ class: "text" }, undo, icon("undo", 14), el("span", {}, "Undo"));
    const retryButton = square("Try again", "retry", retry);
    const go = button({ class: "go", "aria-label": "Write", title: "Write (Enter)" }, submit, icon("send", 15));
    const stop = button({ class: "text stop" }, halt, icon("stop", 12), el("span", {}, "Stop"));
    const closeButton = square("Close (Esc)", "close", () => close());
    const refine = el("div", { class: "refine", role: "group", "aria-label": "Change the draft" },
      CHANGES.map(([label, change]) => button({ class: "chip" }, () => revise(change, ""), label)));
    const line = el("div", { class: "line", role: "status" });
    const bar = el("div", { class: "bar themed", role: "group", "aria-label": "Write for me", hidden: true },
      // Two groups, so a narrow reply box drops the buttons to a second line and nothing else.
      el("div", { class: "row" },
        el("div", { class: "main" }, mark(18), setupText, input),
        el("div", { class: "actions" }, threadChip, undoButton, retryButton, go, stop, setupButton, closeButton)),
      refine,
      line);
    shadow.append(pill, bar);

    /* ---------- talking to the background ---------- */
    async function ask(message) {
      if (!chrome.runtime?.id) throw orphaned();
      const reply = await chrome.runtime.sendMessage(message);
      if (!reply?.ok) throw reply?.error ?? {};
      return reply.value;
    }

    async function refresh() {
      try {
        conn = await ask({ type: "state" });
        if (conn.ready && NEEDS_SETTINGS.has(note?.code)) note = null;
      } catch {
        note = orphaned();
      }
      render();
    }

    function openSettings() {
      ask({ type: "settings" }).catch(() => {
        note = chrome.runtime?.id ? { text: "Click the Draftline icon in Chrome’s toolbar to open settings." } : orphaned();
        render();
      });
    }

    /* ---------- writing ---------- */
    const threadOn = () => useThread ?? conn?.useThread ?? true;

    // What to write when the box is left empty.
    function unprompted() {
      if (context.typed) return POLISH;
      if (context.kind === "reply" && context.conversation && threadOn()) return REPLY;
      return "";
    }

    function request(instruction, change, previous) {
      const thread = threadOn();
      return {
        prompt: instruction,
        change,
        previous,
        tone: conn.tone,
        length: conn.length,
        recipients: thread ? context.recipients : "",
        subject: thread ? context.subject : "",
        conversation: thread ? context.conversation : "",
        typed: change ? "" : context.typed,
        needsSubject: context.needsSubject,
        hasSignature: context.hasSignature,
      };
    }

    async function submit() {
      const said = input.value.trim();
      if (job || pending || (history.length && !said)) return;
      pending = true;
      if (!conn) await refresh();
      if (!pending) return; // Esc while waiting
      pending = false;
      context = adapter.read();
      if (!conn?.ready || !context.connected) return;

      if (history.length) {
        revise(said, said);
        return;
      }
      const instruction = said || unprompted();
      if (!instruction) {
        note = { text: "Type a few words about the email first." };
        render();
        input.focus();
        return;
      }
      start(request(instruction, "", ""), said);
    }

    // Rewrites the draft that's in the message.
    function revise(change, said) {
      if (job || !conn) return;
      context = adapter.read();
      const previous = context.connected ? adapter.written() : "";
      if (previous) start(request(history.at(-1).prompt, change, previous), said);
    }

    function retry() {
      if (job || !last) return;
      context = adapter.read();
      if (context.connected) start(last.payload, last.said);
    }

    function start(payload, said) {
      let port;
      try {
        port = chrome.runtime.connect({ name: "draftline" });
      } catch {
        note = orphaned();
        render();
        return;
      }

      note = null;
      last = { payload, said };
      job = { port, payload, said, raw: "", draft: adapter.draft() };
      const mine = job;
      port.onMessage.addListener((message) => {
        if (job !== mine) return;
        if (message.type === "done") finish({ end: message.end });
        else if (message.type === "error") finish({ error: message });
        else {
          mine.raw = message.type === "reset" ? "" : mine.raw + message.text;
          frame ||= requestAnimationFrame(writeSoFar);
        }
      });
      port.onDisconnect.addListener(() => {
        if (job === mine) finish({ error: { code: "dropped", message: "Draftline lost the connection partway." } });
      });
      port.postMessage({ type: "start", request: payload });
      // Messages on the port stop Chrome putting the background worker to sleep while a model thinks.
      mine.ping = setInterval(() => {
        try {
          port.postMessage({ type: "ping" });
        } catch {
          // The disconnect listener handles this.
        }
      }, 20_000);
      render();
      // The button just pressed may be gone now; keep the keyboard here so Esc can stop it.
      input.focus({ preventScroll: true });
    }

    function writeSoFar() {
      frame = 0;
      if (job) job.draft.update(D.draft.parse(job.raw, { needsSubject: job.payload.needsSubject }).body);
    }

    function endJob() {
      const ended = job;
      job = null;
      clearInterval(ended.ping);
      cancelAnimationFrame(frame);
      frame = 0;
      ended.port.disconnect();
      return ended;
    }

    const problem = ({ code, message, retryAfter }) => ({
      code,
      text: retryAfter ? `${message} Wait ${retryAfter} seconds.` : message,
      retry: !NEEDS_SETTINGS.has(code) && code !== "reload",
    });

    // Things worth a look before sending.
    function checks(body, { prompt, change, typed, previous }, end) {
      const links = D.draft.unexpectedLinks(body, [prompt, change, typed, previous].join("\n"));
      if (links.length) return { kind: "warn", text: `Check before you send. You didn’t type ${links.join(", ")}` };
      const blank = D.draft.blanks(body)[0]?.text;
      if (blank) return { kind: "warn", blank, text: `Fill in ${blank} before you send.` };
      if (end === "length") return { kind: "warn", text: "The draft hit the length limit and stops early." };
      return null;
    }

    const focusIsHere = () => {
      const active = document.activeElement;
      return !active || active === document.body || active === host || editor.contains(active);
    };

    // Finished, stopped or failed: whatever was written stays in the message, with Undo.
    function finish({ end, error, stopped, typing }) {
      const { draft, raw, payload, said } = endJob();
      const parsed = D.draft.parse(raw, { needsSubject: payload.needsSubject, done: true });
      const refused = parsed.declined || end === "refusal";
      // Only move the cursor if the person hasn't gone off to type somewhere else.
      const here = !typing && focusIsHere();

      if (refused || !parsed.body) {
        draft.revert();
        if (refused) note = { text: parsed.reason ? `The model wouldn’t write this: ${parsed.reason}` : "The model wouldn’t write this one. Try saying it another way." };
        else if (error) note = problem(error);
        else note = stopped ? null : problem({ code: "empty", message: "The model sent back an empty draft." });
        render();
        if (here) input.focus({ preventScroll: true });
        return;
      }

      draft.update(parsed.body);
      const result = draft.commit({
        subject: payload.needsSubject ? parsed.subject : "",
        ownSubject: history.at(-1)?.subject,
        native: here,
      });
      history.push({ undo: result.undo, subject: result.subject || history.at(-1)?.subject, prompt: payload.prompt, said });
      input.value = "";
      if (error) note = problem(error);
      else if (stopped) note = { kind: "warn", text: "Stopped early, so this draft is unfinished." };
      else note = checks(parsed.body, payload, end);
      render();
      if (!here) return;
      if (note?.blank && adapter.select(note.blank)) return;
      input.focus({ preventScroll: true });
    }

    function halt() {
      pending = false;
      if (job) finish({ stopped: true });
    }

    function undo() {
      const entry = history.at(-1);
      if (!entry || job) return;
      if (!entry.undo()) {
        note = { kind: "warn", text: `You’ve edited since. Press ${undoKeys} in the message to step back.` };
        render();
        return;
      }
      history.pop();
      note = null;
      if (!history.length) input.value = entry.said;
      context = adapter.read();
      render();
      input.focus({ preventScroll: true });
    }

    /* ---------- rendering ---------- */
    function placeholder() {
      if (job) return "Writing…";
      if (history.length) return "Tell it what to change";
      if (context.typed) return "Enter to polish what you wrote, or say how";
      if (context.kind === "reply") return `Reply to ${context.replyTo || "this"}…${unprompted() ? " or just press Enter" : ""}`;
      if (context.kind === "forward") return "What should your note say?";
      return "What’s the email about?";
    }

    function visible(node, show) {
      if (node.hidden === !show) return;
      node.hidden = !show;
      if (node === go || node === stop) node.dataset.since = performance.now();
    }

    function grow() {
      input.style.height = "auto";
      if (input.scrollHeight) input.style.height = `${input.scrollHeight}px`;
    }

    function renderLine() {
      if (shown === note) return;
      shown = note;
      if (!note) return line.replaceChildren();
      line.dataset.kind = note.kind ?? "bad";
      const [label, act] = note.code === "reload" ? ["Reload tab", () => location.reload()]
        : NEEDS_SETTINGS.has(note.code) ? ["Open settings", openSettings]
        : note.retry ? ["Try again", retry] : [];
      line.replaceChildren(el("span", {}, note.text), ...(label ? [button({ class: "link" }, act, label)] : []));
    }

    function render() {
      pill.hidden = !bar.hidden;
      if (bar.hidden) return;
      const setup = conn?.ready === false && !job;
      const drafted = history.length > 0;
      visible(setupText, setup);
      visible(setupButton, setup);
      visible(input, !setup);
      visible(go, !setup && !job);
      visible(stop, Boolean(job));
      visible(closeButton, !job);
      visible(undoButton, drafted && !job);
      visible(retryButton, drafted && !job);
      visible(threadChip, !setup && !job && !drafted && Boolean(context.conversation));
      visible(refine, drafted && !job);
      go.disabled = drafted && !input.value.trim();
      threadChip.setAttribute("aria-pressed", String(threadOn()));
      threadChip.title = threadOn()
        ? `Reading this conversation so ${conn?.provider ?? "the model"} can answer it. Click to leave it out.`
        : "Not reading this conversation. Click to include it.";
      input.readOnly = Boolean(job);
      input.maxLength = drafted ? D.limits.change : D.limits.prompt;
      input.placeholder = placeholder();
      renderLine();
      grow();
    }

    /* ---------- open, close, keys ---------- */
    function open() {
      context = adapter.read();
      if (!context.connected) return;
      if (bar.hidden) {
        bar.dataset.theme = isDark(editor) ? "dark" : "light";
        bar.hidden = false;
        pill.setAttribute("aria-expanded", "true");
        render();
      }
      input.focus({ preventScroll: true });
      void refresh().then(() => {
        // With no key yet there is no box to type in, so give the keyboard to "Set up".
        if (conn?.ready === false && !bar.hidden && focusIsHere()) setupButton.focus({ preventScroll: true });
      });
    }

    function close() {
      halt();
      bar.hidden = true;
      note = null;
      pill.setAttribute("aria-expanded", "false");
      render();
      editor.focus({ preventScroll: true });
    }

    const handledKeys = new WeakSet();
    function onKey(event) {
      if (bar.hidden || !event.isTrusted || handledKeys.has(event)) return;
      handledKeys.add(event);
      if (event.key === "Escape") {
        event.preventDefault();
        if (job || pending) halt();
        else close();
        return;
      }
      if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      if (event.composedPath()[0] !== input && shadow.activeElement !== input) return;
      event.preventDefault();
      if (!event.repeat) void submit();
    }

    input.addEventListener("input", () => {
      if (note?.kind !== "warn") note = null;
      render();
    });
    // What Enter will do depends on what's in the message right now.
    input.addEventListener("focus", () => {
      if (job) return;
      context = adapter.read();
      render();
    });
    // Typing into the message while it's being written means "I'll take it from here".
    const onBeforeInput = (event) => {
      if (job && event.isTrusted) finish({ stopped: true, typing: true });
    };
    const onInput = (event) => {
      if (!event.isTrusted || job || (!history.length && !note?.blank)) return;
      const written = adapter.written();
      if (!written) {
        // They cleared the message, so start over.
        history.length = 0;
        note = null;
        context = adapter.read();
        render();
      } else if (note?.blank && !written.includes(note.blank)) {
        const blank = D.draft.blanks(written)[0]?.text;
        note = blank ? { kind: "warn", blank, text: `Fill in ${blank} before you send.` } : null;
        renderLine();
      }
    };
    editor.addEventListener("beforeinput", onBeforeInput);
    editor.addEventListener("input", onInput);
    // Coming back from the settings tab.
    const onReturn = () => {
      if (!bar.hidden && document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    // Tab from the subject should still land in the message. Shift+Tab from the message reaches the button.
    pill.addEventListener("focus", (event) => {
      const from = event.relatedTarget;
      if (from && pill.matches(":focus-visible") && from.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING) editor.focus();
    });

    pill.dataset.theme = isDark(editor) ? "dark" : "light";
    render();

    return {
      open,
      onKey,
      retheme() {
        pill.dataset.theme = bar.dataset.theme = isDark(editor) ? "dark" : "light";
      },
      destroy() {
        if (job) endJob();
        editor.removeEventListener("beforeinput", onBeforeInput);
        editor.removeEventListener("input", onInput);
        window.removeEventListener("focus", onReturn);
        document.removeEventListener("visibilitychange", onReturn);
      },
    };
  };
})();
