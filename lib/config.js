// Shared by the service worker, the Gmail content script and the settings page.
(() => {
  const D = (globalThis.Draftline ??= {});

  D.limits = Object.freeze({
    prompt: 2000,
    change: 400,
    message: 2400,
    messages: 6,
    thread: 12000,
    typed: 6000,
    body: 12000,
    subject: 200,
    style: 800,
    name: 80,
  });

  D.tones = Object.freeze([
    { id: "natural", label: "Natural", guide: "Natural. The way a thoughtful person writes to someone they know a little." },
    { id: "friendly", label: "Friendly", guide: "Friendly. Warm and relaxed, without gushing." },
    { id: "formal", label: "Formal", guide: "Formal. Polite and composed, suitable for someone senior or a first contact." },
    { id: "direct", label: "Direct", guide: "Direct. Lead with the point and leave out softeners, while staying courteous." },
  ]);

  D.lengths = Object.freeze([
    { id: "short", label: "Short", guide: "Short. One to three sentences." },
    { id: "medium", label: "Medium", guide: "Medium. One to three short paragraphs." },
    { id: "long", label: "Long", guide: "Long. Cover each point properly, in clear paragraphs." },
  ]);

  D.defaults = Object.freeze({
    provider: "openai",
    models: {},
    modelLists: {},
    baseUrl: "",
    remember: true,
    name: "",
    style: "",
    tone: "natural",
    length: "medium",
    useThread: true,
  });

  D.clip = (value, limit) => (typeof value === "string" ? value.slice(0, limit) : "");
  D.pick = (list, id) => list.find((item) => item.id === id) ?? list[0];
})();
