// Runs the real extension in headless Chrome. Every hostname except localhost resolves to
// the mock server below, so Gmail and the AI providers are all fakes and nothing leaves
// this machine. No real API key is ever needed.
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { createServer as createHttps } from "node:https";
import { createServer as createHttp } from "node:http";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const REPLY = "Hi Priya,\n\nThursday after lunch works for me. How about 2:00 pm?\n\nCould you send the launch plan beforehand so I can read it first?\n\nThanks";
const NEW = "Subject: Planning time next week\n\nHi Dana,\n\nCould we find 30 minutes next week to go over the quarterly plan? I'm free [day] afternoon, and happy to work around you.\n\nThanks";

export async function startMock(work) {
  const key = join(work, "key.pem");
  const cert = join(work, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=mock"], { stdio: "ignore" });

  // mode: ok | unauthorized | rate | drop | refusal | declined | slow | html | empty
  const state = { mode: "ok", requests: [], draft: null, delay: 25 };

  async function handle(request, response) {
    let body = "";
    for await (const chunk of request) body += chunk;
    const host = (request.headers.host ?? "").split(":")[0];
    const path = request.url;
    const played = ["mail.google.com", "api.openai.com", "api.anthropic.com", "generativelanguage.googleapis.com", "openrouter.ai", "localhost", "127.0.0.1"];
    // Chrome's own background traffic ends up here too.
    if (!played.includes(host)) {
      response.writeHead(404);
      return response.end();
    }
    state.requests.push({ host, path, method: request.method, headers: request.headers, body: body ? JSON.parse(body) : null });

    const json = (data, status = 200, headers = {}) => {
      response.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", ...headers });
      response.end(JSON.stringify(data));
    };

    if (host === "mail.google.com") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return response.end(readFileSync(join(root, "test/mock-gmail.html")));
    }
    if (state.mode === "unauthorized") return json({ error: { message: "Incorrect API key provided", code: "invalid_api_key" } }, 401);

    if (request.method === "GET") {
      if (host === "api.openai.com") return json({ data: [{ id: "gpt-6.2-sol" }, { id: "gpt-6.1-terra" }, { id: "gpt-6-luna" }, { id: "gpt-image-2" }] });
      if (host === "api.anthropic.com") return json({ data: [{ id: "claude-sonnet-5-6", display_name: "Claude Sonnet 5.6" }, { id: "claude-opus-5-6", display_name: "Claude Opus 5.6" }, { id: "claude-haiku-5-5", display_name: "Claude Haiku 5.5" }] });
      if (host === "generativelanguage.googleapis.com") return json({ models: [{ name: "models/gemini-4-neon", displayName: "Gemini 4 Neon", supportedGenerationMethods: ["generateContent"] }, { name: "models/gemini-4-hydrogen", displayName: "Gemini 4 Hydrogen", supportedGenerationMethods: ["generateContent"] }] });
      if (host === "openrouter.ai") return json(path.endsWith("/key") ? { data: {} } : { data: [{ id: "google/gemini-4-neon", name: "Google: Gemini 4 Neon" }] });
      return json({ data: [{ id: "llama3.3" }] });
    }

    if (state.mode === "rate") return json({ error: { message: "Rate limit reached", type: "rate_limit_error" } }, 429, { "retry-after": "3" });
    if (state.mode === "html") {
      response.writeHead(502, { "content-type": "text/html" });
      return response.end("<html>Bad gateway</html>");
    }

    const sent = JSON.stringify(state.requests.at(-1).body);
    let text = state.draft ?? (sent.includes("The first line is") ? NEW : REPLY);
    if (state.mode === "declined") text = "DECLINED: That would be a threat.";
    if (state.mode === "empty") text = "";

    const events = [];
    const pieces = text.match(/\S+\s*|\s+/g) ?? [];
    const sse = (data) => `data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;
    if (host === "api.openai.com") {
      for (const delta of pieces) events.push(sse({ type: "response.output_text.delta", delta }));
      events.push(sse(state.mode === "refusal" ? { type: "response.refusal.delta", delta: "No" } : { type: "response.completed" }));
    } else if (host === "api.anthropic.com") {
      events.push(sse({ type: "content_block_start", content_block: { type: "text", text: "" } }));
      for (const piece of pieces) events.push(sse({ type: "content_block_delta", delta: { type: "text_delta", text: piece } }));
      events.push(sse({ type: "message_delta", delta: { stop_reason: "end_turn" } }));
    } else if (host === "generativelanguage.googleapis.com") {
      for (const piece of pieces) events.push(sse({ candidates: [{ content: { parts: [{ text: piece }] } }] }));
      events.push(sse({ candidates: [{ finishReason: "STOP" }] }));
    } else {
      for (const content of pieces) events.push(sse({ choices: [{ delta: { content } }] }));
      events.push(sse({ choices: [{ delta: {}, finish_reason: "stop" }] }));
      events.push(sse("[DONE]"));
    }

    response.writeHead(200, { "content-type": "text/event-stream", "access-control-allow-origin": "*" });
    const cut = state.mode === "drop" ? Math.floor(events.length / 2) : events.length;
    for (let index = 0; index < cut; index += 1) {
      if (response.destroyed) return;
      response.write(events[index]);
      await sleep(state.mode === "slow" ? 400 : state.delay);
    }
    response.end();
  }

  const secure = createHttps({ key: readFileSync(key), cert: readFileSync(cert) }, handle);
  const local = createHttp(handle);
  await new Promise((resolve) => secure.listen(0, "127.0.0.1", resolve));
  await new Promise((resolve) => local.listen(0, "127.0.0.1", resolve));
  return {
    state,
    port: secure.address().port,
    localPort: local.address().port,
    close: () => { secure.closeAllConnections(); secure.close(); local.closeAllConnections(); local.close(); },
  };
}

export async function launch({ shots } = {}) {
  const work = mkdtempSync(join(tmpdir(), "draftline-"));
  const mock = await startMock(work);
  const chrome = spawn(CHROME, [
    "--headless=new",
    "--remote-debugging-pipe",
    "--enable-unsafe-extension-debugging",
    `--user-data-dir=${join(work, "profile")}`,
    `--host-resolver-rules=MAP * 127.0.0.1:${mock.port}, EXCLUDE localhost, EXCLUDE 127.0.0.1`,
    "--ignore-certificate-errors",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--window-size=1280,860",
    "about:blank",
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });

  const pending = new Map();
  const listeners = new Set();
  let next = 0;
  let buffer = "";
  chrome.stdio[4].setEncoding("utf8");
  chrome.stdio[4].on("data", (chunk) => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf("\0")) >= 0) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message.id && pending.has(message.id)) {
        const { resolve, reject, method } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(`${method}: ${message.error.message}`));
        else resolve(message.result);
      } else {
        for (const listener of listeners) listener(message);
      }
    }
  });

  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++next;
    pending.set(id, { resolve, reject, method });
    chrome.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });

  const problems = [];
  listeners.add(({ method, params }) => {
    if (method === "Runtime.exceptionThrown") problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    if (method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(params.type)) {
      problems.push(params.args.map((arg) => arg.value ?? arg.description).join(" "));
    }
  });

  async function attach(targetId) {
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    await send("Runtime.enable", {}, sessionId);
    return sessionId;
  }

  async function wrap(targetId) {
    // Runtime.enable announces each script world, including the extension's content script one.
    const contexts = new Map();
    let sessionId;
    listeners.add((message) => {
      if (!sessionId || message.sessionId !== sessionId) return;
      if (message.method === "Runtime.executionContextCreated") contexts.set(message.params.context.id, message.params.context);
      if (message.method === "Runtime.executionContextDestroyed") contexts.delete(message.params.executionContextId);
      if (message.method === "Runtime.executionContextsCleared") contexts.clear();
    });
    sessionId = (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    await send("Runtime.enable", {}, sessionId);
    const call = (method, params) => send(method, params, sessionId);
    await call("Page.enable");

    async function evaluate(expression) {
      const { result, exceptionDetails } = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    }

    async function until(expression, label = expression, timeout = 8000) {
      const stop = Date.now() + timeout;
      for (;;) {
        const value = await evaluate(expression).catch(() => undefined);
        if (value) return value;
        if (Date.now() > stop) throw new Error(`Timed out waiting for: ${label}`);
        await sleep(60);
      }
    }

    // Finds a visible element inside any Draftline shadow root.
    const find = (selector, text) => `(() => {
      for (const host of document.querySelectorAll("[data-draftline]")) {
        for (const node of host.shadowRoot.querySelectorAll(${JSON.stringify(selector)})) {
          if (node.getClientRects().length && (${JSON.stringify(text ?? null)} === null || node.textContent.includes(${JSON.stringify(text ?? "")}))) return node;
        }
      }
      return null;
    })()`;

    async function clickAt(x, y) {
      await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
      await call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
    }

    async function clickExpression(expression, label) {
      await until(expression, label);
      const { x, y } = await evaluate(`(() => {
        const node = ${expression};
        node.scrollIntoView({ block: "nearest", inline: "nearest" });
        const rect = node.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      })()`);
      await clickAt(x, y);
    }

    // Runs code with the same rights as Draftline's own content script.
    async function inContentScript(extensionId, expression) {
      const context = [...contexts.values()].reverse().find((item) => item.auxData?.type === "isolated" && item.origin.includes(extensionId));
      if (!context) throw new Error("No content script world on this page");
      const { result, exceptionDetails } = await call("Runtime.evaluate", { expression, contextId: context.id, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    }

    const page = {
      inContentScript,
      call,
      evaluate,
      until,
      find,
      targetId,
      click: (selector, text) => clickExpression(find(selector, text), `${selector} ${text ?? ""}`),
      clickPage: (selector) => clickExpression(`document.querySelector(${JSON.stringify(selector)})`, selector),
      wait: (selector, text, timeout) => until(`Boolean(${find(selector, text)})`, `${selector} ${text ?? ""}`, timeout),
      read: (selector, property = "textContent") => evaluate(`${find(selector)}?.${property} ?? null`),
      type: (text) => call("Input.insertText", { text }),
      async press(key, { meta = false, shift = false } = {}) {
        const codes = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowRight: 39 };
        const code = codes[key] ?? key.toUpperCase().charCodeAt(0);
        const modifiers = (meta ? 4 : 0) | (shift ? 8 : 0);
        const text = meta ? undefined : key === "Enter" ? "\r" : key.length === 1 ? key : undefined;
        await call("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: code, modifiers, text });
        await call("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode: code, modifiers });
      },
      async goto(url) {
        // Going to the address you're already on must not pass while the old page is still there.
        await evaluate("window.draftlineOld = true");
        await call("Page.navigate", { url });
        await until(`!window.draftlineOld && document.readyState === "complete" && location.href.startsWith(${JSON.stringify(url.split("?")[0])})`, url);
      },
      async size(width, height, scheme = "light") {
        await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      },
      async shot(name, { full = false } = {}) {
        if (!shots) return;
        mkdirSync(shots, { recursive: true });
        await sleep(350);
        const { data } = await call("Page.captureScreenshot", { format: "png", captureBeyondViewport: full });
        writeFileSync(join(shots, `${name}.png`), Buffer.from(data, "base64"));
      },
    };
    return page;
  }

  const targets = async () => (await send("Target.getTargets", { filter: [{ exclude: false }] })).targetInfos;

  async function waitForTarget(match, label) {
    for (let tries = 0; tries < 120; tries += 1) {
      const found = (await targets()).find(match);
      if (found) return found;
      await sleep(60);
    }
    throw new Error(`No target: ${label}`);
  }

  return {
    mock,
    problems,
    send,
    attach,
    wrap,
    targets,
    waitForTarget,
    async open(url) {
      const { targetId } = await send("Target.createTarget", { url: "about:blank" });
      const page = await wrap(targetId);
      await page.size(1280, 860);
      await page.goto(url);
      return page;
    },
    async load() {
      const { id } = await send("Extensions.loadUnpacked", { path: root });
      return id;
    },
    async close() {
      chrome.kill();
      await new Promise((resolve) => (chrome.exitCode !== null ? resolve() : chrome.once("exit", resolve)));
      mock.close();
      rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
