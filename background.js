importScripts("lib/config.js", "lib/draft.js", "lib/prompt.js", "lib/providers.js", "lib/store.js");

const D = globalThis.Draftline;
const GMAIL = "https://mail.google.com";
const OWN = chrome.runtime.getURL("");

const locked = D.store.lock();

const fromSettings = (sender) => sender.id === chrome.runtime.id && Boolean(sender.url?.startsWith(OWN));
const fromPanel = (sender) => fromSettings(sender) ||
  (sender.id === chrome.runtime.id && sender.frameId === 0 && Boolean(sender.url?.startsWith(`${GMAIL}/`)));

const plainError = (error) => (error instanceof D.ProviderError
  ? { code: error.code, message: error.message, retryAfter: error.retryAfter }
  : { code: "unknown", message: "Draftline ran into a problem. Try again." });

async function connection() {
  await locked;
  const [settings, keys] = await Promise.all([D.store.load(), D.store.keys()]);
  const id = settings.provider in D.providers ? settings.provider : D.defaults.provider;
  const model = D.ai.chooseModel(id, settings);
  const key = keys[id] ?? "";
  const ready = id === "custom" ? Boolean(settings.baseUrl && model) : Boolean(key && model);
  return { settings, id, key, model, ready };
}

// What the panel may know. The key is never part of it.
async function panelState() {
  const { settings, id, model, ready } = await connection();
  return {
    ready,
    provider: D.providers[id].label,
    model: settings.modelLists[id]?.find((item) => item.id === model)?.name ?? model,
    local: id === "custom" && D.ai.isLocal(settings.baseUrl),
    tone: settings.tone,
    length: settings.length,
    useThread: settings.useThread,
  };
}

async function connect({ provider: id, key: pasted, baseUrl: typedUrl, model }) {
  await locked;
  if (!(id in D.providers)) throw new D.ProviderError("request", "Choose a provider first.");
  const { label } = D.providers[id];
  const [saved, settings] = await Promise.all([D.store.keys(), D.store.load()]);
  const custom = id === "custom";
  const baseUrl = custom ? D.ai.cleanBaseUrl(typedUrl ?? "") : "";
  if (custom && !baseUrl) throw new D.ProviderError("address", "Enter a full URL, such as https://api.groq.com/openai/v1 or http://localhost:11434/v1. Only local servers can use plain http.");
  // A key saved for one server must never be sent to another.
  const otherServer = custom && (!settings.baseUrl || new URL(settings.baseUrl).origin !== new URL(baseUrl).origin);
  const key = D.ai.cleanKey(pasted ?? "") || (otherServer ? "" : saved[id]) || "";

  if (!custom && !key) throw new D.ProviderError("key", `Paste your ${label} API key.`);
  if (/[^\x21-\x7e]/.test(key)) throw new D.ProviderError("key", "This key contains characters that don't belong in one. Copy it again from the provider's site.");
  if (key.startsWith("sk-ant-admin")) throw new D.ProviderError("key", "This is an Anthropic admin key, which can't write drafts. Create a standard API key instead.");

  let models = [];
  try {
    models = await D.ai.connect(id, { key, baseUrl });
  } catch (error) {
    // Some compatible servers have no model list. That's fine as long as we know which model to ask for.
    if (!(custom && model && ["model", "request"].includes(error.code))) throw error;
  }
  if (custom && !models.length && !model) throw new D.ProviderError("model", "This endpoint didn't list any models. Enter the model ID yourself.");

  if (key) await D.store.saveKey(id, key);
  else if (custom) await D.store.removeKey(id);
  await D.store.saveIn("modelLists", id, models);
  if (model) await D.store.saveIn("models", id, model);
  else if (models.length) {
    // Forget a choice this key can't use.
    const { models: chosen } = await D.store.load();
    if (chosen[id] && !models.some((item) => item.id === chosen[id])) await D.store.saveIn("models", id, undefined);
  }
  await D.store.save({ provider: id, ...(custom && { baseUrl }) });
  return { count: models.length };
}

async function generate(port, request, signal) {
  const post = (message) => {
    if (!signal.aborted) port.postMessage(message);
  };
  try {
    const { settings, id, key, model, ready } = await connection();
    if (!ready) throw new D.ProviderError("setup", "Connect an AI provider to start writing.");
    if (id === "custom" && !(await chrome.permissions.contains({ origins: [D.ai.originPattern(settings.baseUrl)] }))) {
      throw new D.ProviderError("setup", "Chrome no longer lets Draftline reach your custom provider. Reconnect it in settings.");
    }
    if (!request?.prompt?.trim() && !request?.change?.trim()) throw new D.ProviderError("request", "Say what the email should do first.");

    const end = await D.ai.write(id, { key, model, baseUrl: settings.baseUrl, ...D.prompt.build(request, settings) }, {
      signal,
      onText: (text) => post({ type: "text", text }),
      onReset: () => post({ type: "reset" }),
    });
    post({ type: "done", end });
  } catch (error) {
    post({ type: "error", ...plainError(error) });
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "draftline" || !fromPanel(port.sender)) return port.disconnect();
  const stop = new AbortController();
  let started = false;
  port.onDisconnect.addListener(() => stop.abort());
  // The panel also sends "ping" while it waits. Receiving it is what keeps this worker alive.
  port.onMessage.addListener((message) => {
    if (message?.type !== "start" || started) return;
    started = true;
    void generate(port, message.request, stop.signal);
  });
});

const handlers = {
  state: { allowed: fromPanel, run: panelState },
  settings: { allowed: fromPanel, run: () => chrome.runtime.openOptionsPage() },
  connect: { allowed: fromSettings, run: connect },
};

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const handler = handlers[message?.type];
  if (!handler?.allowed(sender)) return;
  Promise.resolve(handler.run(message)).then(
    (value) => respond({ ok: true, value }),
    (error) => respond({ ok: false, error: plainError(error) }),
  );
  return true;
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "open-draftline" || !tab?.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "open" });
  } catch {
    // Not a Gmail tab, so there is nothing to open.
  }
});

// Gmail tabs that were already open don't get content scripts by themselves, so add them here.
async function joinOpenTabs() {
  const tabs = await chrome.tabs.query({ url: `${GMAIL}/mail/*` });
  const files = chrome.runtime.getManifest().content_scripts.flatMap((entry) => entry.js);
  await Promise.allSettled(tabs.map((tab) => chrome.scripting.executeScript({ target: { tabId: tab.id }, files })));
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === "update") {
    // 0.1.0 kept the preferences text under another name.
    const { writingStyle } = await chrome.storage.local.get("writingStyle");
    if (writingStyle) await D.store.save({ style: writingStyle });
    await chrome.storage.local.remove("writingStyle");
  }
  if (reason === "install") void chrome.runtime.openOptionsPage();
  if (reason === "install" || reason === "update") void joinOpenTabs();
});
