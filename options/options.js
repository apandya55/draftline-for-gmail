(() => {
  const D = globalThis.Draftline;
  const $ = (id) => document.getElementById(id);
  const HOSTED = ["openai", "anthropic", "gemini", "openrouter"];
  const OTHER = "__other__";

  const form = $("connect");
  const keyInput = $("key");
  const addressInput = $("address");
  const typedName = $("typed-name");
  const select = $("model-select");
  const otherModel = $("other-model");
  const nameInput = $("name");
  const styleInput = $("style");

  let settings;
  let keys = {};
  let busy = false;
  let adding = false; // connected already, and adding a second key
  let server = false; // connecting a custom OpenAI-compatible provider or local server
  let typingOther = false;
  let picked = ""; // the service they chose for a key we don't recognise

  const make = (tag, props, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const connected = (id) => (id === "custom"
    ? Boolean(settings.baseUrl && D.ai.chooseModel(id, settings))
    : Boolean(keys[id]));
  const allConnected = () => [...HOSTED, "custom"].filter(connected);
  const current = () => (connected(settings.provider) ? settings.provider : allConnected()[0]);
  // Older OpenAI keys are a bare "sk-".
  const recognise = (key) => D.ai.detect(key) ?? (key.startsWith("sk-") ? "openai" : "");

  function setStatus(text, tone = "") {
    $("status").textContent = text;
    $("status").dataset.tone = tone;
  }

  async function read() {
    [settings, keys] = await Promise.all([D.store.load(), D.store.keys()]);
    if (!(settings.provider in D.providers)) settings.provider = D.defaults.provider;
  }

  /* ---------- rendering ---------- */
  function renderForm() {
    const key = D.ai.cleanKey(keyInput.value);
    $("address-field").hidden = !server;
    $("name-field").hidden = !server;
    $("key-label").textContent = server ? "API key (optional for local servers)" : "Paste your API key";
    $("hint").hidden = server;
    $("providers").hidden = server || key.length < 8 || Boolean(recognise(key));
    $("own-server").textContent = server ? "Use a built-in provider instead" : "Use a custom provider or server";
    $("cancel").hidden = !adding;
    $("submit").textContent = busy ? "Connecting…" : "Connect";
    $("submit").disabled = $("refresh").disabled = busy;
  }

  function modelOptions(id) {
    const list = settings.modelLists[id] ?? [];
    const chosen = D.ai.chooseModel(id, settings);
    const suggested = D.providers[id].preferred;
    const rank = (item) => (suggested.includes(item.id) ? suggested.indexOf(item.id) : suggested.length);
    const sorted = [...list].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id, "en", { numeric: true }));
    if (chosen && !list.some((item) => item.id === chosen)) sorted.unshift({ id: chosen });
    return sorted.map((item) => make("option", { value: `${id}\n${item.id}` }, item.name || item.id));
  }

  function renderReady() {
    const id = current();
    $("connection").textContent = `Ready to write with ${id === "custom" ? "your custom provider" : D.providers[id].label}`;
    // Every connected service shares one list, so switching is just picking a model.
    const groups = allConnected().map((item) => make("optgroup", { label: D.providers[item].label }, ...modelOptions(item)));
    select.replaceChildren(...groups, make("option", { value: OTHER }, "Another model…"));
    select.value = typingOther ? OTHER : `${id}\n${D.ai.chooseModel(id, settings)}`;
    otherModel.hidden = !typingOther;
    $("remove").textContent = allConnected().length > 1 ? `Remove ${D.providers[id].label}` : "Remove key";
  }

  function renderOptions() {
    if (document.activeElement !== nameInput) nameInput.value = settings.name;
    if (document.activeElement !== styleInput) styleInput.value = settings.style;
    for (const group of ["tone", "length"]) {
      const input = document.querySelector(`input[name="${group}"][value="${settings[group]}"]`);
      if (input) input.checked = true;
    }
    $("use-thread").checked = settings.useThread;
    $("remember").checked = settings.remember;
  }

  function render() {
    const ready = Boolean(current());
    form.hidden = ready && !adding;
    $("ready").hidden = !ready || adding;
    if (ready) renderReady();
    renderForm();
    renderOptions();
    document.querySelector("main").hidden = false;
  }

  /* ---------- connecting ---------- */
  for (const link of document.querySelectorAll("[data-provider]")) link.href = D.providers[link.dataset.provider].keyUrl;

  function segment(group, items, onChange) {
    const track = make("div", { className: "track" }, ...items.map((item) => {
      const input = make("input", { type: "radio", name: group, value: item.id });
      input.addEventListener("change", () => onChange(item.id));
      return make("label", {}, input, make("span", {}, item.label));
    }));
    $(group).append(track);
  }
  segment("providers", HOSTED.map((id) => ({ id, label: D.providers[id].label })), (id) => {
    picked = id;
    setStatus("");
  });

  function resetForm() {
    keyInput.value = "";
    typedName.value = "";
    addressInput.value = server ? settings.baseUrl : "";
    picked = "";
    for (const input of form.querySelectorAll('input[name="providers"]')) input.checked = false;
  }

  async function send(message) {
    const reply = await chrome.runtime.sendMessage(message);
    if (!reply?.ok) throw new Error(reply?.error?.message ?? "Draftline didn’t respond. Reload this page and try again.");
    return reply.value;
  }

  // refreshing: ask again with the saved key, to pick up new models.
  async function connect({ refreshing = false } = {}) {
    if (busy) return;
    const key = refreshing ? "" : keyInput.value;
    const id = refreshing ? current() : server ? "custom" : recognise(D.ai.cleanKey(key)) || picked;
    const baseUrl = id === "custom" ? D.ai.cleanBaseUrl(refreshing ? settings.baseUrl : addressInput.value) : "";

    if (!refreshing && !server && !D.ai.cleanKey(key)) {
      setStatus("Paste your API key first.", "bad");
      keyInput.focus();
      return;
    }
    if (!id) {
      setStatus("Choose which service this key is from.", "bad");
      return;
    }
    if (id === "custom" && !baseUrl) {
      setStatus("Enter a full URL, such as https://api.groq.com/openai/v1 or http://localhost:11434/v1. Only local servers can use plain http.", "bad");
      addressInput.focus();
      return;
    }
    try {
      // Chrome only allows asking for access straight from the click, so this comes first.
      if (id === "custom" && !(await chrome.permissions.request({ origins: [D.ai.originPattern(baseUrl)] }))) {
        setStatus("Draftline needs access to that URL to talk to your custom provider.", "bad");
        return;
      }
      busy = true;
      renderForm();
      setStatus(refreshing ? "Refreshing models…" : "Checking…");
      await send({ type: "connect", provider: id, key, baseUrl, model: server ? typedName.value.trim() : "" });
      adding = false;
      server = false;
      await read();
      resetForm();
      setStatus(refreshing ? "Models updated." : "Connected.", "good");
    } catch (error) {
      setStatus(error.message, "bad");
    } finally {
      busy = false;
      await read();
      render();
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void connect();
  });
  $("refresh").addEventListener("click", () => void connect({ refreshing: true }));
  keyInput.addEventListener("input", () => {
    if ($("status").dataset.tone === "bad") setStatus("");
    renderForm();
  });

  $("own-server").addEventListener("click", () => {
    server = !server;
    resetForm();
    setStatus("");
    renderForm();
    (server ? addressInput : keyInput).focus();
  });
  $("add").addEventListener("click", () => {
    adding = true;
    server = false;
    resetForm();
    setStatus("");
    render();
    keyInput.focus();
  });
  $("cancel").addEventListener("click", () => {
    adding = false;
    server = false;
    resetForm();
    setStatus("");
    render();
  });
  $("remove").addEventListener("click", async () => {
    const id = current();
    await D.store.removeKey(id);
    if (id === "custom") await D.store.save({ baseUrl: "" });
    await read();
    if (current()) await D.store.save({ provider: current() });
    await read();
    setStatus("Key removed.");
    render();
  });

  select.addEventListener("change", async () => {
    typingOther = select.value === OTHER;
    otherModel.hidden = !typingOther;
    if (typingOther) {
      otherModel.value = "";
      otherModel.focus();
      return;
    }
    const [id, model] = select.value.split("\n");
    await D.store.saveIn("models", id, model);
    await D.store.save({ provider: id });
    setStatus("Saved.", "good");
  });
  otherModel.addEventListener("change", async () => {
    const model = otherModel.value.trim();
    if (!model) return;
    typingOther = false;
    await D.store.saveIn("models", current(), model);
    setStatus("Saved.", "good");
  });

  /* ---------- options, saved as you type ---------- */
  let flashTimer;
  async function savePreference(patch) {
    let text = "Saved";
    try {
      await D.store.save(patch);
    } catch {
      text = "Couldn’t save";
    }
    $("saved").textContent = text;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { $("saved").textContent = ""; }, 1800);
  }

  let typingTimer;
  let pending = {};
  function saveSoon(patch) {
    Object.assign(pending, patch);
    clearTimeout(typingTimer);
    typingTimer = setTimeout(saveNow, 400);
  }
  function saveNow() {
    clearTimeout(typingTimer);
    if (!Object.keys(pending).length) return;
    const patch = pending;
    pending = {};
    void savePreference(patch);
  }
  window.addEventListener("pagehide", saveNow);

  nameInput.maxLength = D.limits.name;
  styleInput.maxLength = D.limits.style;
  nameInput.addEventListener("input", () => saveSoon({ name: nameInput.value }));
  styleInput.addEventListener("input", () => saveSoon({ style: styleInput.value }));
  nameInput.addEventListener("blur", saveNow);
  styleInput.addEventListener("blur", saveNow);
  $("use-thread").addEventListener("change", (event) => void savePreference({ useThread: event.target.checked }));
  $("remember").addEventListener("change", async (event) => {
    await D.store.setRemember(event.target.checked);
    await savePreference({});
  });
  segment("tone", D.tones, (tone) => void savePreference({ tone }));
  segment("length", D.lengths, (length) => void savePreference({ length }));

  /* ---------- shortcut and erase ---------- */
  async function showShortcut() {
    const command = (await chrome.commands.getAll()).find((item) => item.name === "open-draftline");
    $("shortcut").textContent = command?.shortcut || "no shortcut set";
  }
  $("change-shortcut").addEventListener("click", () => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));

  const dialog = $("erase-dialog");
  $("erase").addEventListener("click", () => {
    dialog.returnValue = "";
    dialog.showModal();
  });
  dialog.addEventListener("close", async () => {
    if (dialog.returnValue !== "erase") return;
    pending = {};
    await D.store.erase();
    location.reload();
  });

  chrome.storage.onChanged.addListener(async () => {
    await read();
    if (!busy) render();
  });
  window.addEventListener("focus", () => void showShortcut());

  void read().then(() => {
    render();
    if (!form.hidden) keyInput.focus();
  });
  void showShortcut();
})();
