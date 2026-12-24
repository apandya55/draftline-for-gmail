// Everything that depends on Gmail's page structure lives in this file.
(() => {
  const D = (globalThis.Draftline ??= {});

  const editorSelector = [
    'div.Am[contenteditable="true"]',
    '[g_editable="true"][contenteditable="true"]',
    '[aria-label="Message Body"][contenteditable="true"]',
  ].join(", ");
  const messageSelector = ".adn .a3s, [data-message-id] .a3s, [data-legacy-message-id] .a3s";
  const signatureSelector = '.gmail_signature, .gmail_signature_prefix, [data-smartmail="gmail_signature"]';
  const quoteSelector = '.gmail_quote_container, .gmail_quote, .gmail_attr, blockquote[type="cite"]';
  const protectedSelector = `${signatureSelector}, ${quoteSelector}, .gmail_extra`;
  const hiddenSelector = 'script, style, noscript, template, [hidden], [aria-hidden="true"]';
  const nonTextSelector = "script, style, noscript, template";
  const writtenOnly = `${protectedSelector}, ${hiddenSelector}`; // the person's own words
  const messageText = `${signatureSelector}, ${quoteSelector}, ${hiddenSelector}`; // one email, without its history
  const quotedText = nonTextSelector; // a quote, including hidden trimmed content and titles/signatures
  const blockTags = new Set(["ADDRESS", "ARTICLE", "BLOCKQUOTE", "DIV", "H1", "H2", "H3", "HR", "LI", "P", "PRE", "SECTION", "TABLE", "TR", "UL", "OL"]);

  function plainText(root, ignored, { includeHidden = false } = {}) {
    const chunks = [];
    const endsLine = () => !chunks.length || chunks.at(-1).endsWith("\n");

    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        chunks.push(node.nodeValue.replace(/\s+/g, " "));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches(ignored) || (!includeHidden && node.style.display === "none")) return;
      if (node.tagName === "BR") {
        chunks.push("\n");
        return;
      }
      const block = blockTags.has(node.tagName);
      if (block && !endsLine()) chunks.push("\n");
      node.childNodes.forEach(visit);
      if (block && !endsLine()) chunks.push("\n");
      if (node.tagName === "TD" || node.tagName === "TH") chunks.push(" ");
    }

    root.childNodes.forEach(visit);
    return chunks.join("")
      .replace(/[\u200b\ufeff]/g, "")
      .replace(/\u00a0/g, " ")
      .replace(/[^\S\n]*\n[^\S\n]*/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  const hasContent = (fragment, text) => Boolean(text || fragment.querySelector("img, table, hr, video, audio"));

  // The part of the editor above the signature and quoted history.
  function editableRange(editor) {
    const range = document.createRange();
    range.selectNodeContents(editor);
    const first = editor.querySelector(protectedSelector);
    if (first) {
      let boundary = first;
      const before = document.createRange();
      while (boundary.parentElement !== editor) {
        before.selectNodeContents(boundary.parentElement);
        before.setEndBefore(boundary);
        const fragment = before.cloneContents();
        if (hasContent(fragment, plainText(fragment, writtenOnly))) break;
        boundary = boundary.parentElement;
      }
      range.setEndBefore(boundary);
    }
    return range;
  }

  const composeRoot = (editor) => editor.closest(".M9, form") || editor.closest('.AD, [role="dialog"]') || editor.parentElement;
  const isPopup = (editor) => Boolean(editor.closest('.AD, [role="dialog"]'));

  function isVisible(node) {
    return Boolean(node?.getClientRects().length) && getComputedStyle(node).visibility !== "hidden";
  }

  // The thread an inline reply belongs to. A separate compose window can sit on top of
  // any unrelated thread, so it gets none.
  function openThread(editor) {
    if (isPopup(editor)) return null;
    const main = editor.closest('[role="main"], main');
    if (!main) return null;

    for (let scope = editor.parentElement; scope && main.contains(scope); scope = scope.parentElement) {
      const subjects = [...scope.querySelectorAll("h2.hP, h2[data-thread-perm-id]")].filter(isVisible);
      if (subjects.length > 1) return null;
      if (!subjects.length) continue;

      const messageNodes = [...scope.querySelectorAll(messageSelector)]
        .filter((message) => !message.closest(protectedSelector) && !message.contains(editor));
      const messages = messageNodes
        .map((message) => {
          const sender = message.closest(".adn, [data-message-id], [data-legacy-message-id]")?.querySelector(".gD");
          return {
            from: normalizeName((sender?.getAttribute("name") || sender?.textContent || "").trim()).slice(0, 100),
            text: plainText(message, messageText, { includeHidden: !isVisible(message) }),
          };
        })
        .filter((message) => message.text);
      const lastNode = messageNodes.at(-1);
      const lastQuoteEl = lastNode?.querySelector('.gmail_quote_container, .gmail_quote, blockquote[type="cite"]');
      const lastQuote = lastQuoteEl ? normalizeQuotedNames(plainText(lastQuoteEl, quotedText, { includeHidden: true })) : "";

      if (messages.length || lastQuote || scope === main) return { subject: subjects[0].innerText.trim(), messages, lastQuote };
    }
    return null;
  }

  const nameSuffix = /^(?:jr|sr|ii|iii|iv|v|phd|ph\.d|md|m\.d|ma|m\.a|ms|m\.s|mba|ncc|esq|cpa|rn|dds|lcsw|lpc|ed\.?d)\.?$/i;

  // Schools and workplaces often store names as "Last, First". Flip those to "First Last"
  // so the model doesn't treat one person as two recipients.
  function normalizeName(raw) {
    const clean = (raw || "").trim().replace(/^["']+|["']+$/g, "").trim();
    if (!clean || clean.includes("@")) return clean;
    const match = clean.match(/^([^\s,]+),\s*([^,]+)$/);
    if (match && !nameSuffix.test(match[2].trim().split(/\s+/)[0])) {
      return `${match[2].trim()} ${match[1].trim()}`;
    }
    return clean;
  }

  function recipientNames(root) {
    const selectors = [
      '[name="to"] [email], [name="to"] [data-hovercard-id], [name="to"] [data-name]',
      '.oL.aDm [email], .oL.aDm [data-hovercard-id], .aDm [email], .aDm [data-hovercard-id], .vN[email], .vN [email]',
    ];
    let nodes = [...root.querySelectorAll(selectors[0])];
    if (!nodes.length) nodes = [...root.querySelectorAll(selectors[1])];
    const names = nodes
      .map((chip) => normalizeName(chip.getAttribute("data-name") || chip.getAttribute("name") || chip.textContent || ""))
      .filter((name) => name && !name.includes("@"));
    return [...new Set(names)];
  }

  const firstName = (name) => {
    const clean = normalizeName(name);
    return clean && !clean.includes("@") && clean !== "me" ? clean.replace(/^["']|["',]+$/g, "").split(/[\s,]+/)[0].slice(0, 30) : "";
  };

  // Normalize "On ..., Last, First <email> wrote:" headers inside Gmail's quoted history.
  function normalizeQuotedNames(text) {
    return text.replace(/(\bOn\s+[^\n]+?\s+)([^\s,<>\n]+),\s*([^<>\n,]+?)(\s*<[^>\n]+>\s*wrote:)/g,
      (_, prefix, last, first, suffix) => `${prefix}${normalizeName(`${last}, ${first}`)}${suffix}`);
  }

  function conversationText(messages) {
    const { messages: most, message: perMessage, thread } = D.limits;
    const parts = messages.slice(-most).map(({ from, text }) =>
      `${from ? `From ${from}:\n` : ""}${text.length > perMessage ? `${text.slice(0, perMessage)}…` : text}`);
    // The newest message matters most, so the oldest go first.
    while (parts.length > 1 && parts.join("\n\n---\n\n").length > thread) parts.shift();
    return parts.join("\n\n---\n\n").slice(0, thread);
  }

  function read(editor) {
    if (!editor.isConnected) return { connected: false };

    const root = composeRoot(editor);
    const thread = openThread(editor);
    const subjectField = [...root.querySelectorAll('input[name="subjectbox"]')].find(isVisible);
    const subject = (subjectField?.value.trim() || root.querySelector('input[name="subject"]')?.value.trim() || thread?.subject || "").slice(0, 300);
    const fragment = editableRange(editor).cloneContents();
    const typed = plainText(fragment, writtenOnly).slice(0, D.limits.typed);

    const editorQuoteEl = editor.querySelector('.gmail_quote_container, .gmail_quote, blockquote[type="cite"]');
    const rootQuoteEl = !editorQuoteEl ? root.querySelector('.gmail_quote_container, .gmail_quote, blockquote[type="cite"]') : null;
    const editorQuoted = editorQuoteEl ? normalizeQuotedNames(plainText(editorQuoteEl, quotedText, { includeHidden: true })) : "";
    const rootQuoted = rootQuoteEl ? normalizeQuotedNames(plainText(rootQuoteEl, quotedText, { includeHidden: true })) : "";
    const quoted = [editorQuoted, rootQuoted, thread?.lastQuote || ""].sort((a, b) => b.length - a.length)[0];
    // Gmail collapses earlier messages in a thread, so visible .a3s nodes often hold only
    // the newest email. Include the quoted history whenever it has lines not in visible messages.
    const visibleMessages = thread?.messages ?? [];
    const visibleJoined = visibleMessages.map((message) => message.text).join("\n");
    const quotedLines = quoted.split("\n").map((line) => line.trim()).filter((line) => line.length >= 16);
    const hasEarlier = Boolean(quoted) && (!visibleMessages.length || quotedLines.some((line) => !visibleJoined.includes(line)));
    let conversation = "";
    if (visibleMessages.length && !hasEarlier) {
      conversation = conversationText(visibleMessages);
    } else if (quoted && visibleMessages.length) {
      const latest = conversationText(visibleMessages.slice(-1));
      conversation = `${latest}\n\n---\n\nEarlier messages in this thread:\n${quoted}`.slice(0, D.limits.thread);
    } else if (quoted) {
      conversation = quoted.slice(0, D.limits.thread);
    }

    const messages = visibleMessages.length ? visibleMessages : quoted ? [{ from: "", text: quoted }] : [];
    const names = recipientNames(root);

    const forwarding = /^(fwd?|fw):/i.test(subject) || /-{5,}\s*Forwarded message/i.test(quoted);
    const replying = !forwarding && (/^re:/i.test(subject) || Boolean(thread) || Boolean(quoted));
    const lastSender = [...messages].reverse().map((message) => firstName(message.from)).find(Boolean);

    return {
      connected: true,
      kind: forwarding ? "forward" : replying ? "reply" : "new",
      replyTo: (replying && lastSender) || firstName(names[0]) || "",
      recipients: names.join("\n").slice(0, 400),
      subject,
      conversation,
      typed,
      hasSignature: Boolean(editor.querySelector(signatureSelector)),
      needsSubject: Boolean(subjectField && !subjectField.value.trim()),
    };
  }

  const fire = (node, inputType, data) => node.dispatchEvent(new InputEvent("input", { bubbles: true, inputType, data }));

  // Gmail writes one <div> per line, with <div><br></div> for blank ones.
  function lines(text) {
    const fragment = document.createDocumentFragment();
    for (const line of text.split("\n")) {
      const div = document.createElement("div");
      div.dir = "auto";
      div.append(line ? document.createTextNode(line) : document.createElement("br"));
      fragment.append(div);
    }
    return fragment;
  }

  // Chrome's own editing keeps ⌘Z working, but next to a signature or quote it can merge the two
  // and swallow lines. So it's only used on a message that has neither.
  function typeInto(editor, text) {
    const selection = window.getSelection();
    editor.focus();
    selection.removeAllRanges();
    selection.addRange(editableRange(editor));
    // If Gmail swallowed the edit, don't claim it worked.
    return document.execCommand("insertText", false, text) &&
      plainText(editor, hiddenSelector).includes(text.split("\n")[0].trim().slice(0, 40));
  }

  function setValue(field, value) {
    field.value = value;
    fire(field, "insertText", value);
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // A subject is filled only when it's empty or still the one Draftline suggested.
  function fillSubject(field, subject, ownSubject) {
    const before = field?.value ?? "";
    if (!field || !subject || (before.trim() && before !== ownSubject)) return null;
    setValue(field, subject);
    return () => {
      if (field.value === subject) setValue(field, before);
    };
  }

  const subjectBox = (editor) => [...composeRoot(editor).querySelectorAll('input[name="subjectbox"]')].find(isVisible);

  function undoFor(editor, before, restoreSubject) {
    const after = editor.textContent;
    return () => {
      if (!editor.isConnected || editor.textContent !== after) return false;
      editor.replaceChildren(...before.map((node) => node.cloneNode(true)));
      fire(editor, "historyUndo", null);
      restoreSubject?.();
      editor.focus();
      return true;
    };
  }

  // Writes a draft into the message as it arrives. commit() keeps it; revert() puts things back.
  function liveDraft(editor) {
    const before = [...editor.childNodes].map((node) => node.cloneNode(true));
    const restore = () => editor.replaceChildren(...before.map((node) => node.cloneNode(true)));
    let text = "";
    let nodes = [];
    let parent = null;
    let next = null;

    function update(value) {
      if (!editor.isConnected || !value || value === text) return;
      text = value;
      if (!parent) {
        // Clear what was there, above the signature and quote, the first time there's something to show.
        const range = editableRange(editor);
        range.deleteContents();
        parent = range.startContainer;
        next = parent.childNodes[range.startOffset] ?? null;
      }
      nodes.forEach((node) => node.remove());
      const fragment = lines(editor.querySelector(protectedSelector) ? `${value}\n` : value);
      nodes = [...fragment.childNodes];
      parent.insertBefore(fragment, next?.parentNode === parent ? next : null);
    }

    return {
      update,
      revert() {
        if (!parent || !editor.isConnected) return;
        restore();
        fire(editor, "historyUndo", null);
      },
      commit({ subject, ownSubject, native }) {
        if (native && !editor.querySelector(protectedSelector)) {
          restore();
          if (!typeInto(editor, text)) {
            const value = text;
            restore();
            text = "";
            nodes = [];
            parent = null;
            update(value);
            fire(editor, "insertText", value);
          }
        } else {
          fire(editor, "insertText", text);
        }
        const restoreSubject = fillSubject(subjectBox(editor), subject, ownSubject);
        return { subject: restoreSubject ? subject : "", undo: undoFor(editor, before, restoreSubject) };
      },
    };
  }

  // Selects a [blank] so typing replaces it.
  function select(editor, wanted) {
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.data.indexOf(wanted);
      if (at < 0) continue;
      editor.focus();
      window.getSelection().setBaseAndExtent(node, at, node, at + wanted.length);
      return true;
    }
    return false;
  }

  // Finds a safe place above the editor where Draftline stays in normal vertical flow
  // and isn't overlapped by Gmail's grid/positioned editor wrappers (such as .Ar.Au).
  function cannotHostBefore(target, parent) {
    const style = getComputedStyle(target);
    if (style.position === "absolute" || style.position === "fixed") return true;
    const parentStyle = getComputedStyle(parent);
    if (/^(inline-)?grid$/.test(parentStyle.display)) return true;
    if (/^(inline-)?flex$/.test(parentStyle.display) && /^row/.test(parentStyle.flexDirection)) return true;
    if (/^inline(-block)?$/.test(parentStyle.display)) return true;
    if (/^table(?!-cell$)/.test(parentStyle.display)) return true;
    if (parent.classList.contains("Ar") || parent.classList.contains("Au")) return true;
    return false;
  }

  function mount(editor, host) {
    const root = composeRoot(editor);
    let anchor = editor;
    while (anchor.parentElement && anchor.parentElement !== root && anchor.parentElement !== document.body) {
      if (!cannotHostBefore(anchor, anchor.parentElement)) break;
      anchor = anchor.parentElement;
    }
    anchor.before(host);

    // Verify visually that the editor sits below the host; if they still overlap
    // (e.g. a renamed Gmail wrapper or negative offset), climb out of it.
    while (anchor.parentElement && anchor !== root && anchor.parentElement !== document.body) {
      const hRect = host.getBoundingClientRect();
      const eRect = editor.getBoundingClientRect();
      if (!hRect.height || !eRect.height || eRect.top >= hRect.bottom - 2) break;
      anchor = anchor.parentElement;
      while (anchor.parentElement && anchor.parentElement !== root && anchor.parentElement !== document.body && /^table(?!-cell$)/.test(getComputedStyle(anchor.parentElement).display)) {
        anchor = anchor.parentElement;
      }
      anchor.before(host);
    }
    return anchor;
  }

  const adapter = (editor) => ({
    read: () => read(editor),
    // The person's own words, above the signature and quote.
    written: () => plainText(editableRange(editor).cloneContents(), writtenOnly).slice(0, D.limits.body),
    draft: () => liveDraft(editor),
    select: (wanted) => select(editor, wanted),
  });

  D.gmail = { editorSelector, isVisible, mount, adapter };
})();
