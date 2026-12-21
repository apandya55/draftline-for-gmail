// Settings live in chrome.storage.local, one entry per setting so two writers never overwrite each other.
// Keys live there too, or in chrome.storage.session when "remember" is off. Content scripts get neither.
(() => {
  const D = (globalThis.Draftline ??= {});
  const names = Object.keys(D.defaults);

  async function lock() {
    for (const area of [chrome.storage.local, chrome.storage.session]) {
      try {
        await area.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
      } catch {
        // Older Chrome versions only support this on the session area.
      }
    }
  }

  async function load() {
    const saved = await chrome.storage.local.get(names);
    return { ...D.defaults, ...saved };
  }

  async function save(patch) {
    await chrome.storage.local.set(Object.fromEntries(Object.entries(patch).filter(([name]) => names.includes(name))));
  }

  // models and modelLists are maps, so they need a merge rather than a plain write.
  async function saveIn(name, id, value) {
    const map = { ...(await chrome.storage.local.get(name))[name] };
    if (value === undefined) delete map[id];
    else map[id] = value;
    await chrome.storage.local.set({ [name]: map });
  }

  async function keys() {
    const [local, session] = await Promise.all([
      chrome.storage.local.get("keys"),
      chrome.storage.session.get("keys"),
    ]);
    return { ...local.keys, ...session.keys };
  }

  async function writeKeys(map, remember) {
    const [target, other] = remember
      ? [chrome.storage.local, chrome.storage.session]
      : [chrome.storage.session, chrome.storage.local];
    await target.set({ keys: map });
    await other.remove("keys");
  }

  async function saveKey(provider, key) {
    const [{ remember }, map] = await Promise.all([load(), keys()]);
    await writeKeys({ ...map, [provider]: key }, remember);
  }

  async function removeKey(provider) {
    const [{ remember }, map] = await Promise.all([load(), keys()]);
    delete map[provider];
    await writeKeys(map, remember);
  }

  async function setRemember(remember) {
    const map = await keys();
    await save({ remember });
    await writeKeys(map, remember);
  }

  async function erase() {
    await Promise.all([chrome.storage.local.clear(), chrome.storage.session.clear()]);
  }

  D.store = { lock, load, save, saveIn, keys, saveKey, removeKey, setRemember, erase };
})();
