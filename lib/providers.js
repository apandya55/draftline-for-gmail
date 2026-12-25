// One entry per AI provider: how to list models, how to ask for a draft, how to read the reply.
(() => {
  const D = (globalThis.Draftline ??= {});
  const MAX_TOKENS = 8000;
  const CHAT_MAX_TOKENS = 4096;
  const FIRST_BYTE_MS = 90_000;
  const IDLE_MS = 60_000;

  class ProviderError extends Error {
    constructor(code, message, extra = {}) {
      super(message);
      this.code = code;
      Object.assign(this, extra);
    }
  }

  const bearer = (key) => (key ? { Authorization: `Bearer ${key}` } : {});
  const byId = (item) => ({ id: item.id, name: item.name || item.display_name || item.id });

  function chatRequest(base, { key, model, system, user, lean }) {
    return {
      url: `${base}/chat/completions`,
      headers: bearer(key),
      body: {
        model,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        stream: true,
        // Newer OpenAI-style servers renamed this field, so the retry uses the new name.
        [lean ? "max_completion_tokens" : "max_tokens"]: CHAT_MAX_TOKENS,
      },
    };
  }

  function chatEvent(data) {
    if (data.error) return { error: data.error };
    const choice = data.choices?.[0];
    if (!choice) return {};
    const content = choice.delta?.content ?? choice.message?.content;
    const text = Array.isArray(content) ? content.map((part) => part.text ?? "").join("") : content;
    const end = { stop: "stop", length: "length", content_filter: "refusal", error: "error" }[choice.finish_reason];
    return { text: text || "", end: end ?? (choice.finish_reason ? "stop" : undefined) };
  }

  const providers = {
    openai: {
      label: "OpenAI",
      placeholder: "sk-…",
      keyUrl: "https://platform.openai.com/api-keys",
      preferred: ["gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.3-astra", "gpt-6-luna"],
      models: (key) => ({ url: "https://api.openai.com/v1/models", headers: bearer(key) }),
      readModels: (data) => data.data
        .map(byId)
        .filter(({ id }) => /^(gpt-|o\d|chatgpt-|ft:)/.test(id) &&
          !/audio|realtime|image|tts|transcribe|search|codex|instruct|embedding|moderation|live|cyber|deep-research|computer/.test(id) &&
          !/-\d{4}(-\d{2}-\d{2})?$/.test(id)),
      request: ({ key, model, system, user, lean }) => ({
        url: "https://api.openai.com/v1/responses",
        headers: bearer(key),
        body: {
          model,
          instructions: system,
          input: user,
          stream: true,
          store: false,
          max_output_tokens: MAX_TOKENS,
          ...(!lean && /^(gpt-6|o\d)/.test(model) && { reasoning: { effort: "low" } }),
        },
      }),
      event: (data) => {
        switch (data.type) {
          case "response.output_text.delta": return { text: data.delta };
          case "response.refusal.delta": return { end: "refusal" };
          case "response.completed": return { end: "stop" };
          case "response.incomplete":
            return { end: data.response?.incomplete_details?.reason === "content_filter" ? "refusal" : "length" };
          case "response.failed": return { error: data.response?.error ?? {} };
          case "error": return { error: data.error ?? data };
          default: return {};
        }
      },
    },

    anthropic: {
      label: "Anthropic",
      placeholder: "sk-ant-…",
      keyUrl: "https://platform.claude.com/settings/keys",
      preferred: ["claude-sonnet-5-6", "claude-opus-5-6", "claude-haiku-5-5"],
      headers: (key) => ({
        "x-api-key": key,
        "anthropic-version": "2026-10-21",
        // Anthropic refuses browser requests unless the caller says the key belongs to the person using it.
        "anthropic-dangerous-direct-browser-access": "true",
      }),
      models(key) {
        return { url: "https://api.anthropic.com/v1/models?limit=100", headers: this.headers(key) };
      },
      readModels: (data) => data.data.map(byId),
      request({ key, model, system, user, lean }) {
        const effort = !lean && /^claude-(opus-(4-[5-9]|5)|sonnet-(4-6|5)|haiku-5|fable|mythos)/.test(model);
        // If a safety filter stops a harmless email, Anthropic retries it on another Claude model in the same call.
        const fallback = !lean && /^claude-(opus-5|sonnet-5-[56]|fable-5-[12])/.test(model);
        return {
          url: "https://api.anthropic.com/v1/messages",
          headers: { ...this.headers(key), ...(fallback && { "anthropic-beta": "server-side-fallback-2026-07-01" }) },
          body: {
            model,
            max_tokens: MAX_TOKENS,
            system,
            messages: [{ role: "user", content: user }],
            stream: true,
            ...(effort && { output_config: { effort: "low" } }),
            ...(fallback && { fallbacks: "default" }),
          },
        };
      },
      event: (data) => {
        switch (data.type) {
          case "content_block_start":
            // Everything before this block came from a model that stopped partway.
            if (data.content_block?.type === "fallback") return { reset: true };
            return { text: data.content_block?.type === "text" ? data.content_block.text : "" };
          case "content_block_delta": return { text: data.delta?.type === "text_delta" ? data.delta.text : "" };
          case "message_delta": {
            const reason = data.delta?.stop_reason;
            if (!reason) return {};
            if (reason === "refusal") return { end: "refusal" };
            return { end: /max_tokens|context_window/.test(reason) ? "length" : "stop" };
          }
          case "error": return { error: data.error ?? {} };
          default: return {};
        }
      },
    },

    gemini: {
      label: "Google Gemini",
      placeholder: "AIza…",
      keyUrl: "https://aistudio.google.com/apikey",
      preferred: ["gemini-4-neon", "gemini-4-hydrogen", "gemini-4-carbon", "gemini-3.8-flash"],
      models: (key) => ({
        url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200",
        headers: { "x-goog-api-key": key },
      }),
      readModels: (data) => data.models
        .filter((model) => model.supportedGenerationMethods?.includes("generateContent"))
        .map((model) => ({ id: model.name.replace(/^models\//, ""), name: model.displayName || model.name }))
        .filter(({ id }) => /^gem/.test(id) && !/image|tts|audio|live|embedding|robotics|computer|banana/.test(id)),
      request: ({ key, model, system, user, lean }) => ({
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
        headers: { "x-goog-api-key": key },
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: {
            maxOutputTokens: MAX_TOKENS,
            ...(!lean && /^gemini-[34]/.test(model) && { thinkingConfig: { thinkingLevel: "low" } }),
          },
        },
      }),
      event: (data) => {
        if (data.error) return { error: data.error };
        if (data.promptFeedback?.blockReason) return { end: "refusal" };
        const candidate = data.candidates?.[0];
        const text = (candidate?.content?.parts ?? []).filter((part) => !part.thought).map((part) => part.text ?? "").join("");
        const reason = candidate?.finishReason;
        if (!reason) return { text };
        return { text, end: { STOP: "stop", MAX_TOKENS: "length" }[reason] ?? "refusal" };
      },
    },

    openrouter: {
      label: "OpenRouter",
      placeholder: "sk-or-…",
      keyUrl: "https://openrouter.ai/settings/keys",
      preferred: ["google/gemini-4-neon", "openai/gpt-6.2-sol", "anthropic/claude-sonnet-5.6", "openai/gpt-6.1-terra", "openrouter/auto"],
      // The model list is public, so it can't tell a good key from a bad one. This can.
      check: (key) => ({ url: "https://openrouter.ai/api/v1/key", headers: bearer(key) }),
      models: (key) => ({ url: "https://openrouter.ai/api/v1/models", headers: bearer(key) }),
      readModels: (data) => data.data
        .filter((model) => model.architecture?.output_modalities?.includes("text") ?? true)
        .map(byId),
      request: (options) => chatRequest("https://openrouter.ai/api/v1", options),
      event: chatEvent,
    },

    custom: {
      label: "Custom provider",
      placeholder: "Leave empty if not required",
      preferred: [],
      models: (key, base) => ({ url: `${base}/models`, headers: bearer(key) }),
      readModels: (data) => (data.data ?? data.models ?? []).map((model) => byId({ ...model, id: model.id ?? model.name })),
      request: (options) => chatRequest(options.baseUrl, options),
      event: chatEvent,
    },
  };

  // People paste keys with quotes, line breaks, "Bearer" or a whole .env line around them.
  function cleanKey(value) {
    return value.trim()
      .replace(/^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*/, "")
      .replace(/^Bearer\s+/i, "")
      .replace(/[\s"'`]/g, "");
  }

  // Only prefixes that belong to one provider. A plain "sk-" could be several.
  function detect(key) {
    if (/^sk-ant-/.test(key)) return "anthropic";
    if (/^sk-or-/.test(key)) return "openrouter";
    if (/^sk-(proj|svcacct)-/.test(key)) return "openai";
    if (/^(AIza|AQ\.)/.test(key)) return "gemini";
    return null;
  }

  function cleanBaseUrl(value) {
    let text = value.trim();
    if (!text) return "";
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `${/^(localhost|127\.|\[::1\])/.test(text) ? "http" : "https"}://${text}`;
    let url;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    const local = ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
    if (url.username || url.password) return null;
    const path = url.pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|models|responses)$/, "");
    return url.origin + path;
  }

  function readError(status, detail, label, { key, retryAfter, local } = {}) {
    const type = `${detail?.code ?? ""} ${detail?.type ?? ""} ${detail?.status ?? ""}`;
    const text = String(detail?.message ?? (typeof detail === "string" ? detail : ""));
    const all = `${type} ${text}`;
    const make = (code, message, extra) => new ProviderError(code, message, extra);

    if (local && status === 403) {
      return make("access", "Your local server blocked the request. In Ollama, set OLLAMA_ORIGINS to chrome-extension://* and restart it.");
    }
    if (status === 401 || /API[ _]key not valid|API_KEY_INVALID|invalid_api_key|authentication_error|UNAUTHENTICATED/i.test(all)) {
      return make("key", `${label} didn't accept your API key. Check that it's complete and still active.`);
    }
    if (status === 402 || /insufficient_quota|billing|credit balance|insufficient credits/i.test(all)) {
      return make("billing", `Your ${label} account is out of credit or over its spending limit. Add credit there, then try again.`);
    }
    if (status === 429 || /rate_limit|RESOURCE_EXHAUSTED/i.test(type)) {
      return make("rate", `${label} is limiting how fast you can send requests.`, { retryAfter });
    }
    if (status === 413 || /context_length|context window|too long|too many tokens|maximum context/i.test(all)) {
      return make("length", "That's too much text for this model. Turn off the conversation, or choose a model that can read more.");
    }
    if (status === 404 || /model_not_found|not_found_error|does not exist/i.test(all)) {
      return make("model", `${label} couldn't find that model, or your key can't use it. Choose another model in settings.`);
    }
    if (status === 403) return make("access", `Your ${label} key isn't allowed to do this. Check its permissions, or choose another model.`);
    if (status >= 500 || /overloaded|server_error|UNAVAILABLE/i.test(type)) {
      return make("busy", `${label} is having trouble right now. Try again in a moment.`);
    }
    // Unknown problem: the provider's own words are the most useful thing to show.
    const safe = (key ? text.replaceAll(key, "your key") : text).replace(/\s+/g, " ").trim().slice(0, 220);
    return make("request", safe ? `${label} couldn't write this draft: ${safe}` : `${label} couldn't write this draft. Try again, or choose another model.`);
  }

  async function* readEvents(stream) {
    const decoder = new TextDecoder();
    let buffer = "";
    const take = (chunk) => {
      const data = chunk.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).replace(/^ /, "")).join("\n");
      return data || null;
    };
    for await (const bytes of stream) {
      buffer += decoder.decode(bytes, { stream: true });
      // Hold back a trailing \r: its \n may be in the next chunk.
      const held = buffer.endsWith("\r") ? "\r" : "";
      buffer = buffer.slice(0, buffer.length - held.length).replace(/\r\n?/g, "\n");
      let end;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const data = take(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        if (data) yield data;
      }
      buffer += held;
    }
    const rest = take((buffer + decoder.decode()).replace(/\r\n?/g, "\n"));
    if (rest) yield rest;
  }

  // The Chrome permission that covers a custom provider or server.
  const originPattern = (baseUrl) => {
    const url = new URL(baseUrl);
    return `${url.protocol}//${url.hostname}/*`;
  };

  const isLocal = (baseUrl) => /^http:\/\/(localhost|127\.0\.0\.1)/.test(baseUrl ?? "");

  function unreachable(provider, options) {
    if (provider.label === providers.custom.label) {
      return new ProviderError("network", `Nothing answered at ${options.baseUrl}. Check that the provider or server is reachable and the URL is right.`);
    }
    return new ProviderError("network", `Couldn't reach ${provider.label}. Check your connection and try again.`);
  }

  async function failure(response, provider, options) {
    const text = await response.text().catch(() => "");
    let detail = text;
    try {
      const data = JSON.parse(text);
      const parsed = Array.isArray(data) ? data[0] : data;
      detail = parsed.error ?? parsed;
    } catch {
      if (/^\s*</.test(text)) detail = "";
    }
    const wait = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
    return {
      detail,
      error: readError(response.status, detail, provider.label, {
        key: options.key,
        retryAfter: Number.isFinite(wait) ? Math.min(Math.max(wait, 1), 600) : undefined,
        local: isLocal(options.baseUrl),
      }),
    };
  }

  const post = ({ url, headers, body }, signal) => fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    credentials: "omit",
    redirect: "error",
    signal,
  });

  // Streams a draft. Calls onText with each piece, onReset when earlier pieces should be thrown away.
  // Resolves to "stop", "length" or "refusal".
  async function write(id, options, { signal, onText, onReset }) {
    const provider = providers[id];
    const watchdog = new AbortController();
    let timer;
    const touch = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(() => watchdog.abort(), ms);
    };
    const either = AbortSignal.any([signal, watchdog.signal]);

    try {
      touch(FIRST_BYTE_MS);
      let response = await post(provider.request(options), either);

      if (response.status === 400) {
        const { detail, error } = await failure(response, provider, options);
        // A model that doesn't know an optional field gets one more try without the extras.
        const optional = /reasoning|effort|thinking|fallback|max_(completion_)?tokens|beta|unsupported|unrecognized|unknown (parameter|field|name)/i;
        if (error.code !== "request" || !optional.test(JSON.stringify(detail))) throw error;
        response = await post(provider.request({ ...options, lean: true }), either);
      }
      if (!response.ok) throw (await failure(response, provider, options)).error;

      let end;
      let wrote = false;
      const handle = (data) => {
        const event = provider.event(data);
        if (event.error || event.end === "error") {
          throw readError(Number(event.error?.code) || 0, event.error, provider.label, { key: options.key });
        }
        if (event.reset) onReset();
        if (event.text) {
          wrote = true;
          onText(event.text);
        }
        if (event.end && end !== "refusal") end = event.end;
      };

      // Some servers ignore stream: true and answer with one JSON object.
      if (/application\/json/i.test(response.headers.get("content-type") ?? "")) {
        handle(await response.json());
      } else {
        for await (const data of readEvents(response.body)) {
          touch(IDLE_MS);
          // Some compatible servers mark the end only with [DONE].
          if (data === "[DONE]") {
            if (wrote) end ??= "stop";
            continue;
          }
          let parsed;
          try {
            parsed = JSON.parse(data);
          } catch {
            continue;
          }
          handle(parsed);
        }
      }

      if (end) return end;
      throw new ProviderError("dropped", wrote
        ? `${provider.label} stopped before finishing the draft.`
        : `${provider.label} sent back an empty reply. Try again, or choose another model.`);
    } catch (error) {
      if (error instanceof ProviderError || signal.aborted) throw error;
      if (watchdog.signal.aborted) {
        throw new ProviderError("timeout", `${provider.label} took too long to answer. Try again, or choose a faster model.`);
      }
      throw unreachable(provider, options);
    } finally {
      clearTimeout(timer);
    }
  }

  async function getJson({ url, headers }, provider, options) {
    let response;
    try {
      response = await fetch(url, { headers, credentials: "omit", redirect: "error", signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      if (error.name === "TimeoutError") throw new ProviderError("timeout", `${provider.label} took too long to answer. Try again.`);
      throw unreachable(provider, options);
    }
    if (!response.ok) throw (await failure(response, provider, options)).error;
    try {
      return await response.json();
    } catch {
      throw new ProviderError("request", "That URL answered, but not like an OpenAI-compatible API. Most endpoints end in /v1.");
    }
  }

  // Checks a key without spending tokens, and returns the models it can use.
  async function connect(id, { key, baseUrl }) {
    const provider = providers[id];
    const options = { key, baseUrl };
    if (provider.check) await getJson(provider.check(key), provider, options);
    const data = await getJson(provider.models(key, baseUrl), provider, options);
    let list;
    try {
      list = provider.readModels(data);
    } catch {
      throw new ProviderError("request", "The model list came back in a form Draftline can't read.");
    }
    const seen = new Set();
    return list
      .filter((model) => model.id && !seen.has(model.id) && seen.add(model.id))
      .map(({ id: modelId, name }) => ({ id: modelId, name }));
  }

  function chooseModel(id, settings) {
    const list = settings.modelLists[id] ?? [];
    const suggested = providers[id].preferred;
    return settings.models[id] ||
      (list.length ? suggested.find((model) => list.some((item) => item.id === model)) ?? list[0].id : suggested[0]) ||
      "";
  }

  Object.assign(D, { providers, ProviderError });
  D.ai = { write, connect, chooseModel, cleanKey, cleanBaseUrl, detect, isLocal, originPattern, readEvents };
})();
