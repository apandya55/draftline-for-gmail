// Reads model output, including half-finished output while it streams in.
(() => {
  const D = (globalThis.Draftline ??= {});
  const declined = "DECLINED:";
  // Some models translate the label even when told not to.
  const subjectLine = /^[*_#\s]*(?:subject|asunto|objet|betreff|oggetto|assunto|onderwerp)[*_]*\s*[::][*_]*[^\S\n]*(.*)$/i;

  const couldBecome = (text, marker) => marker.toLowerCase().startsWith(text.toLowerCase());

  // Strip invisible Unicode characters and lookalike spaces that some models emit (S39).
  function sanitize(text) {
    return text
      .replace(/[\u200b\u200e\u200f\ufeff]/g, "")
      .replace(/[\u202f\u00a0\u3164]/g, " ");
  }

  function parse(raw, { needsSubject = false, done = false } = {}) {
    let text = sanitize(raw)
      .replace(/\r\n?/g, "\n")
      .replace(/^\s*<think(?:ing)?>[\s\S]*?(?:<\/think(?:ing)?>|$)/i, "")
      .trimStart();
    if (!done && /^<(?:t(?:h(?:i(?:n(?:k(?:i(?:n(?:g)?)?)?)?)?)?)?)?$/i.test(text)) text = "";

    text = text.replace(/^```[^\n]*(?:\n|$)/, "").trimStart();
    if (done) text = text.replace(/\n?```\s*$/, "");

    if (text.startsWith(declined)) return { declined: true, reason: text.slice(declined.length).trim(), subject: "", body: "" };

    const empty = { declined: false, reason: "", subject: "", body: "" };
    if (!done && text && (couldBecome(text, declined) || couldBecome(text, "Subject:"))) return empty;

    const [first] = text.split("\n", 1);
    const match = first.match(subjectLine);
    let subject = "";
    if (match) {
      subject = needsSubject ? match[1].replace(/[*_]+$/, "").trim().slice(0, D.limits.subject) : "";
      text = text.slice(first.length).trimStart();
    }

    const body = (done ? text.trimEnd() : text).replace(/[^\S\n]+\n/g, "\n").replace(/\n{3,}/g, "\n\n");
    return { ...empty, subject, body: body.slice(0, D.limits.body) };
  }

  // Blanks the model left for the sender, such as [date].
  function blanks(text) {
    return [...text.matchAll(/\[[^[\]\n]{1,48}\](?!\()/g)].map((match) => ({ text: match[0], start: match.index }));
  }

  // Links the sender never typed. They may have come from someone else's email.
  function unexpectedLinks(text, known) {
    const found = text.match(/\b(?:https?:\/\/|www\.)[^\s<>()[\]"']+/gi) ?? [];
    return [...new Set(found.map((link) => link.replace(/[.,;:!?]+$/, "")))].filter((link) => !known.includes(link));
  }

  D.draft = { declined, sanitize, parse, blanks, unexpectedLinks };
})();
