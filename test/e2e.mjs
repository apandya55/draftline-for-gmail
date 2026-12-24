// End-to-end tests: the real extension in headless Chrome, against the mock mail page and
// mock providers. Run with `node test/e2e.mjs`. Set SHOTS=<folder> to save screenshots.
import assert from "node:assert/strict";
import { launch, sleep } from "./harness.mjs";

const browser = await launch({ shots: process.env.SHOTS });
const { mock } = browser;
const results = [];

async function test(name, run) {
  Object.assign(mock.state, { mode: "ok", draft: null, delay: 25 });
  try {
    await run();
    results.push(true);
    console.log(`  ok    ${name}`);
  } catch (error) {
    results.push(false);
    console.log(`  FAIL  ${name}\n        ${error.message.split("\n").join("\n        ")}`);
    await gmail?.shot(`fail-${results.length}`).catch(() => {});
  }
}

const GMAIL = "https://mail.google.com/mail/u/0/";
const lastPost = () => mock.state.requests.filter((r) => r.method === "POST").at(-1);
const posts = () => mock.state.requests.filter((r) => r.method === "POST").length;

let gmail;
let options;

const editorText = (id = "reply") => gmail.evaluate(`document.getElementById("${id}").innerText`);
const settle = () => sleep(400); // Write and Stop ignore presses for a moment after they swap
const barOpen = () => gmail.evaluate(`Boolean(${gmail.find(".bar")})`);
const note = () => gmail.read(".line span");
const boxValue = () => gmail.read("textarea.ask", "value");
const writing = () => gmail.evaluate(`${gmail.find("textarea.ask")}?.readOnly === true`);

// A fresh page, so keys.js loads before the page's own scripts, as it does in real use.
async function fresh(query = "") {
  await gmail.goto(`${GMAIL}${query}`);
  await gmail.wait(".pill");
}

async function openBar() {
  await gmail.click(".pill");
  await gmail.wait("textarea.ask");
  await sleep(150); // the bar asks the background what's connected
}

async function ask(text) {
  await gmail.click("textarea.ask");
  if (text) await gmail.type(text);
  await gmail.press("Enter");
}

// Runs something that should send one request, and waits for the writing to finish.
async function request(action) {
  const before = posts();
  await action();
  for (let tries = 0; posts() === before; tries += 1) {
    if (tries > 100) throw new Error("No request was sent");
    await sleep(50);
  }
  await gmail.until(`${gmail.find("textarea.ask")}?.readOnly === false`, "writing to finish", 20000);
  await settle();
}

const draft = (text) => request(() => ask(text));

// The signature and quoted history, exactly as they sit at the top level of the reply.
const tail = () => gmail.evaluate(`[...document.querySelectorAll("#reply > .gmail_signature_prefix, #reply > .gmail_signature, #reply > .gmail_quote")].map((n) => n.outerHTML).join("")`);

async function connectFromOptions({ key }) {
  await options.call("Page.bringToFront");
  if (await options.evaluate(`document.getElementById("connect").hidden`)) await options.clickPage("#add");
  await options.clickPage("#key");
  await options.type(key);
  await options.evaluate(`document.getElementById("status").textContent = ""; delete document.getElementById("status").dataset.tone`);
  await options.clickPage("#submit");
  return status();
}

async function status() {
  await options.until(`Boolean(document.getElementById("status").dataset.tone)`, "a status on the settings page");
  return options.evaluate(`[document.getElementById("status").dataset.tone, document.getElementById("status").textContent]`);
}

const heading = () => options.evaluate(`document.getElementById("connection").textContent`);
const choose = (value) => options.evaluate(`(() => {
  const select = document.getElementById("model-select");
  select.value = ${JSON.stringify(value)};
  select.dispatchEvent(new Event("change"));
})()`);

async function inWorker(extensionId, expression) {
  const worker = await browser.waitForTarget((t) => t.type === "service_worker" && t.url.includes(extensionId), "service worker");
  const session = await browser.attach(worker.targetId);
  const { result, exceptionDetails } = await browser.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, session);
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description);
  return result.value;
}

try {
  // Open Gmail first: installing must reach tabs that are already there.
  gmail = await browser.open(GMAIL);
  const extensionId = await browser.load();
  const optionsTarget = await browser.waitForTarget((t) => t.url.includes("options/options.html"), "settings open on install");
  options = await browser.wrap(optionsTarget.targetId);
  await options.size(1100, 820);

  console.log("Install and setup");
  await test("adds its button to a Gmail tab that was already open", async () => {
    await gmail.call("Page.bringToFront");
    await gmail.wait(".pill", "Write for me");
    await gmail.shot("gmail-closed");
  });

  await test("without a key, the bar offers setup and sends nothing", async () => {
    await gmail.click(".pill");
    await gmail.wait(".setup", "Add your API key");
    await gmail.shot("gmail-setup");
    assert.equal(posts(), 0);
    await gmail.press("Escape");
    assert.equal(await barOpen(), false, "Esc closes it");
  });

  await test("settings open on install and ask for one thing", async () => {
    await options.call("Page.bringToFront");
    await options.until(`!document.querySelector("main").hidden && !document.getElementById("connect").hidden`);
    assert.equal(await options.evaluate(`document.getElementById("ready").hidden`), true);
    await options.shot("options-first-run");
  });

  await test("an empty key is refused before any request", async () => {
    const before = mock.state.requests.length;
    await options.clickPage("#submit");
    assert.equal((await status())[0], "bad");
    assert.equal(mock.state.requests.length, before);
  });

  await test("a rejected key shows the reason and is not saved", async () => {
    mock.state.mode = "unauthorized";
    const [tone, text] = await connectFromOptions({ key: "sk-proj-wrong-test-key" });
    mock.state.mode = "ok";
    assert.equal(tone, "bad");
    assert.match(text, /didn’t accept|didn't accept/);
    assert.equal(await inWorker(extensionId, `D.store.keys().then((k) => JSON.stringify(k))`), "{}");
    await options.evaluate(`document.getElementById("key").value = ""`);
  });

  await test("pasting a key is enough: the service is recognised and only text models listed", async () => {
    const [tone] = await connectFromOptions({ key: `  "sk-proj-test-not-a-real-key"  ` });
    assert.equal(tone, "good");
    assert.equal(await heading(), "Ready to write with OpenAI");
    assert.equal(await options.evaluate(`document.querySelectorAll("#model-select optgroup option").length`), 3);
    await options.shot("options-connected");
  });

  await test("content scripts cannot read the saved key", async () => {
    const stored = await inWorker(extensionId, `chrome.storage.local.get("keys").then((v) => v.keys.openai)`);
    assert.equal(stored, "sk-proj-test-not-a-real-key");
    await gmail.call("Page.bringToFront");
    await gmail.wait(".pill");
    for (const area of ["local", "session"]) {
      const outcome = await gmail.inContentScript(extensionId, `chrome.storage.${area}.get(null).then((v) => "read " + JSON.stringify(v), (error) => error.message)`);
      assert.match(outcome, /not allowed/, `storage.${area}: ${outcome}`);
    }
  });

  console.log("Writing a reply");
  await test("typing and shortcuts in the bar never reach Gmail", async () => {
    await gmail.call("Page.bringToFront");
    await fresh();
    await openBar();
    for (const key of ["e", "r", "c"]) await gmail.press(key);
    await gmail.press("Enter", { shift: true });
    assert.equal(await boxValue(), "erc\n");
    await gmail.press("Escape");
    assert.equal(await barOpen(), false, "Esc closes the bar");
    assert.equal(await gmail.evaluate("window.leaks.length"), 0, "keys reached the page");
    assert.equal(await gmail.evaluate("document.activeElement.id"), "reply", "focus goes back to the message");
  });

  await test("one line and Enter writes the reply into the email, above the signature", async () => {
    await fresh();
    await openBar();
    assert.match(await gmail.read("textarea.ask", "placeholder"), /Reply to Priya… or just press Enter/);
    await gmail.shot("gmail-bar");
    await draft("thursday works, ask for the plan");
    const text = await editorText();
    assert.match(text, /Thursday after lunch/);
    assert.ok(text.indexOf("Thursday after lunch") < text.indexOf("Sam Rivera"), "signature moved");
    assert.equal(await gmail.evaluate(`document.querySelectorAll("#reply .gmail_signature").length`), 1);
    assert.equal(await gmail.evaluate("window.sent"), 0);
    assert.match(lastPost().body.input, /<conversation>[\s\S]*half an hour/);
    assert.equal(lastPost().body.store, false);
    assert.equal(lastPost().headers.authorization, "Bearer sk-proj-test-not-a-real-key");
    await gmail.shot("gmail-drafted");
  });

  await test("Undo puts the message back and your note back in the box", async () => {
    await gmail.click("button", "Undo");
    await gmail.until(`!document.getElementById("reply").innerText.includes("Thursday after lunch")`);
    assert.match(await editorText(), /Sam Rivera/);
    assert.equal(await boxValue(), "thursday works, ask for the plan");
  });

  await test("Enter on an empty box writes a non-committal reply", async () => {
    await fresh();
    await openBar();
    await draft("");
    assert.match(lastPost().body.input, /haven't decided anything/);
    assert.match(await editorText(), /Thursday after lunch/);
  });

  await test("the conversation can be left out", async () => {
    await fresh();
    await openBar();
    await gmail.click(".row .chip", "Thread");
    assert.ok(!(await gmail.read("textarea.ask", "placeholder")).includes("just press Enter"));
    await draft("say yes");
    assert.ok(!JSON.stringify(lastPost().body).includes("half an hour"), "the thread was sent");
  });

  await test("a typed change rewrites the draft, keeping your edits and first request", async () => {
    await fresh();
    await openBar();
    await draft("say thursday works");
    await gmail.clickPage("#reply > div:first-child");
    await gmail.type("EDITED ");
    await draft("mention friday too");
    const sent = lastPost().body.input;
    assert.match(sent, /<request>\s*say thursday works/);
    assert.match(sent, /<previous_draft>[\s\S]*EDITED/);
    assert.match(sent, /<change>\s*mention friday too/);
    assert.equal((await editorText()).match(/Hi Priya/g).length, 1, "the draft was replaced, not added again");
    await gmail.click("button", "Undo");
    await gmail.until(`document.getElementById("reply").innerText.includes("EDITED")`, "the edited draft again");
  });

  await test("one click makes it shorter or more formal", async () => {
    await fresh();
    await openBar();
    await draft("say thursday works");
    await request(() => gmail.click(".refine button", "Shorter"));
    assert.match(lastPost().body.input, /<change>\s*Make it shorter/);
    await request(() => gmail.click(".refine button", "More formal"));
    assert.match(lastPost().body.input, /<request>\s*say thursday works/);
    assert.match(lastPost().body.input, /<change>\s*Make it more formal/);
    await gmail.shot("gmail-changed");
  });

  await test("rewrite after rewrite leaves the signature and quoted history untouched", async () => {
    await fresh();
    await gmail.evaluate(`document.getElementById("reply").insertAdjacentHTML("beforeend", '<div class="gmail_quote"><div class="gmail_attr">On Tue, Priya wrote:</div><blockquote type="cite">Old <b>thread</b></blockquote></div>')`);
    const before = await tail();
    await openBar();
    await draft("say yes");
    assert.equal(await tail(), before, "after the first draft");
    await request(() => gmail.click(".refine button", "Shorter"));
    assert.equal(await tail(), before, "after one change");
    await request(() => gmail.click(".refine button", "Friendlier"));
    await request(() => gmail.click('button[aria-label="Try again"]'));
    assert.equal(await tail(), before, "after several changes");
    assert.equal((await editorText()).match(/Hi Priya/g).length, 1);
    await gmail.shot("gmail-rewritten");
    await gmail.click("button", "Undo");
    assert.equal(await tail(), before, "after Undo");
  });

  await test("with no signature, rewrites still replace the draft cleanly", async () => {
    await fresh("?popup");
    await openBar();
    await draft("ask to meet");
    await request(() => gmail.click(".refine button", "Shorter"));
    await request(() => gmail.click(".refine button", "More formal"));
    const text = await editorText("compose");
    assert.equal(text.match(/Hi (Priya|Dana)/g).length, 1, text);
    assert.match(text, /Thanks\s*$/);
  });

  await test("Enter polishes what you already typed, and Undo brings it back", async () => {
    await fresh();
    await gmail.clickPage("#reply > div:first-child");
    await gmail.type("yeah thurs ok send plan");
    await openBar();
    assert.match(await gmail.read("textarea.ask", "placeholder"), /polish/);
    await draft("");
    assert.match(lastPost().body.input, /<typed_text>\s*yeah thurs ok send plan/);
    assert.ok(!(await editorText()).includes("yeah thurs ok"), "the rough words are replaced");
    await gmail.click("button", "Undo");
    await gmail.until(`document.getElementById("reply").innerText.includes("yeah thurs ok send plan")`);
  });

  await test("clearing the message puts the bar back to the start", async () => {
    await fresh();
    await openBar();
    await draft("say yes");
    await gmail.clickPage("#reply > div:first-child");
    await gmail.evaluate(`document.execCommand("selectAll"); document.execCommand("delete")`);
    await gmail.until(`!(${gmail.find(".refine")})`, "the quick changes to go away");
    assert.ok(!(await gmail.evaluate(`Boolean(${gmail.find("button", "Undo")})`)));
  });

  console.log("New message");
  await test("fills the subject and selects the blank so you can type over it", async () => {
    await fresh("?popup");
    await openBar();
    await draft("ask to meet about the quarterly plan");
    assert.equal(await gmail.evaluate(`document.querySelector('[name="subjectbox"]').value`), "Planning time next week");
    assert.match(await note(), /\[day\]/);
    assert.equal(await gmail.evaluate("getSelection().toString()"), "[day]");
    await gmail.shot("gmail-new-message");
    await gmail.type("Tuesday");
    await gmail.until(`!(${gmail.find(".line span")})`, "the reminder to clear");
    assert.match(await editorText("compose"), /free Tuesday afternoon/);
  });

  await test("never overwrites a subject you wrote", async () => {
    await fresh("?popup");
    await gmail.clickPage('[name="subjectbox"]');
    await gmail.type("My subject");
    await openBar();
    await draft("ask to meet");
    assert.match(await editorText("compose"), /Thursday/);
    assert.equal(await gmail.evaluate(`document.querySelector('[name="subjectbox"]').value`), "My subject");
  });

  await test("an empty box on a blank new message asks for a few words", async () => {
    await fresh("?popup");
    await openBar();
    const before = posts();
    await ask("");
    assert.match(await note(), /Type a few words/);
    assert.equal(posts(), before);
  });

  await test("Tab from the subject still goes to the message", async () => {
    await fresh("?popup");
    await gmail.clickPage('[name="subjectbox"]');
    await gmail.press("Tab");
    await gmail.until(`document.activeElement.id === "compose"`, "focus in the message");
    await gmail.press("Tab", { shift: true });
    await gmail.until(`document.activeElement.hasAttribute("data-draftline")`, "Shift+Tab reaches the button");
  });

  console.log("When things go wrong");
  await test("Esc stops the writing and keeps what arrived; Esc again closes", async () => {
    await fresh();
    await openBar();
    mock.state.mode = "slow";
    await ask("say yes");
    await gmail.until(`document.getElementById("reply").innerText.includes("Hi")`, "the first words in the email");
    await gmail.shot("gmail-writing");
    await gmail.press("Escape");
    await gmail.until(`Boolean(${gmail.find(".line span")})`);
    assert.match(await note(), /unfinished/);
    assert.match(await editorText(), /Hi[\s\S]*Sam Rivera/);
    assert.equal(await barOpen(), true, "first Esc only stops");
    await gmail.press("Escape");
    assert.equal(await barOpen(), false);
  });

  await test("typing in the message while it writes takes over", async () => {
    await fresh();
    await openBar();
    mock.state.mode = "slow";
    await ask("say yes");
    await gmail.until(`document.getElementById("reply").innerText.includes("Hi")`);
    const before = posts();
    await gmail.clickPage("#reply > div:first-child");
    await gmail.type("MINE");
    await gmail.until(`${gmail.find("textarea.ask")}?.readOnly === false`);
    await sleep(900);
    const text = await editorText();
    assert.match(text, /MINE/);
    assert.match(text, /Sam Rivera/);
    assert.ok(!text.includes("Thanks"), "the draft kept writing");
    assert.equal(posts(), before);
  });

  await test("a dropped connection keeps the text and offers another try", async () => {
    await fresh();
    await openBar();
    mock.state.mode = "drop";
    await draft("say yes");
    assert.match(await note(), /stopped before finishing/);
    assert.match(await editorText(), /Hi Priya/);
    await gmail.shot("gmail-dropped");
    mock.state.mode = "ok";
    await request(() => gmail.click(".line button", "Try again"));
    assert.match(await editorText(), /Thanks/);
    assert.equal(await gmail.evaluate(`Boolean(${gmail.find(".line span")})`), false);
  });

  for (const [mode, expected] of [
    ["rate", /limiting how fast[\s\S]*Wait 3 seconds/],
    ["unauthorized", /accept your API key/],
    ["html", /having trouble/],
    ["empty", /empty/],
    ["refusal", /wouldn’t write|wouldn't write/],
    ["declined", /That would be a threat/],
  ]) {
    await test(`explains a ${mode} reply and leaves the email alone`, async () => {
      await fresh();
      await openBar();
      const before = await editorText();
      mock.state.mode = mode;
      await draft("say yes please");
      assert.match(await note(), expected);
      if (mode === "unauthorized") assert.match(await gmail.read(".line"), /Open settings/);
      assert.equal(await editorText(), before);
      assert.equal(await boxValue(), "say yes please");
      await gmail.shot(`gmail-error-${mode}`);
    });
  }

  await test("pressing Enter twice sends one request", async () => {
    await fresh();
    await openBar();
    const before = posts();
    await request(async () => {
      await gmail.type("say yes");
      await gmail.press("Enter");
      await gmail.press("Enter");
    });
    assert.equal(posts(), before + 1);
  });

  await test("a double click on Write does not stop the draft it started", async () => {
    await fresh();
    await openBar();
    mock.state.delay = 90;
    await gmail.type("say yes");
    await gmail.click("button.go");
    await gmail.click("button.stop");
    assert.equal(await writing(), true, "the draft was stopped");
    await gmail.until(`document.getElementById("reply").innerText.includes("Thanks")`);
  });

  await test("closing the message stops the request and removes the bar", async () => {
    await fresh();
    await openBar();
    mock.state.mode = "slow";
    await ask("say yes");
    await gmail.evaluate(`document.querySelector("form.M9").remove()`);
    await gmail.until(`document.querySelectorAll("[data-draftline]").length === 0`);
  });

  await test("markup in a draft lands as text, not as HTML", async () => {
    await fresh();
    await openBar();
    mock.state.draft = 'Hello <img src=x onerror="window.injected=1"> & <b>bye</b>';
    await draft("say hello");
    assert.match(await editorText(), /<b>bye<\/b>/);
    assert.equal(await gmail.evaluate(`window.injected ?? document.querySelectorAll("#reply img, #reply b").length`), 0);
  });

  await test("warns about a link you didn't type", async () => {
    await fresh();
    await openBar();
    mock.state.draft = "Please pay at https://pay.example.net/now today.";
    await draft("answer them");
    assert.match(await note(), /pay\.example\.net/);
    await gmail.shot("gmail-link-warning");
  });

  console.log("Keyboard shortcut, themes, sizes");
  await test("the shortcut opens the bar on the message being written", async () => {
    await fresh();
    await inWorker(extensionId, `chrome.tabs.query({ url: "https://mail.google.com/mail/*" }).then((tabs) => Promise.all(tabs.map((t) => chrome.tabs.sendMessage(t.id, { type: "open" }))))`);
    await gmail.wait("textarea.ask");
  });

  await test("normalizes Last, First names and includes collapsed quoted thread history", async () => {
    await fresh();
    await gmail.evaluate(`(() => {
      document.querySelector(".gD").setAttribute("name", "Toone, Damon");
      document.querySelector(".gD").textContent = "Toone, Damon";
      const chip = document.querySelector('[name="to"] [data-name]');
      chip.setAttribute("data-name", "Toone, Damon");
      chip.textContent = "Toone, Damon";
      const second = chip.cloneNode(true);
      second.setAttribute("data-name", "Smith, Jane");
      second.textContent = "Smith, Jane";
      chip.after(second);
      document.querySelector(".a3s").insertAdjacentHTML("beforeend",
        '<div class="gmail_quote" style="display:none"><div class="gmail_attr">On Mon, Dec 7, 2026 at 10:19 AM Pandya, Arnav &lt;a@example.edu&gt; wrote:</div><blockquote type="cite">Hi Mr. Toone, I will send you an updated EC list soon. Here is a long earlier thread with plenty of extra context so it exceeds the single visible message length.</blockquote></div>');
    })()`);
    await openBar();
    await draft("sending my ec list");
    const sent = lastPost().body.input;
    assert.match(sent, /<recipients>\s*Damon Toone\nJane Smith\s*<\/recipients>/);
    assert.match(sent, /Hi Mr\. Toone/);
    assert.match(sent, /updated EC list soon/);
    assert.match(sent, /Arnav Pandya/);
  });

  await test("handles a very long thread and rapid open/close without breaking", async () => {
    await fresh();
    await gmail.evaluate(`(() => {
      const long = "Previous message context. ".repeat(1000);
      document.querySelector(".a3s").insertAdjacentHTML("beforeend",
        '<div class="gmail_quote" style="display:none"><blockquote>' + long + '</blockquote></div>');
    })()`);
    for (let i = 0; i < 3; i += 1) {
      await openBar();
      await gmail.click('button[aria-label="Close (Esc)"]');
      assert.equal(await barOpen(), false);
    }
    await openBar();
    await draft("quick follow up");
    assert.ok(lastPost().body.input.length < 15000, "huge thread was clipped safely");
  });

  await test("mounts above Gmail's overlapping .Ar.Au wrapper so open and close clicks work", async () => {
    await fresh("?overlap");
    const closedBoxes = await gmail.evaluate(`(() => {
      const h = document.querySelector("[data-draftline]").getBoundingClientRect();
      const e = document.getElementById("reply").getBoundingClientRect();
      return { hostBottom: h.bottom, editorTop: e.top };
    })()`);
    assert.ok(closedBoxes.editorTop >= closedBoxes.hostBottom - 1, `pill overlapped editor: ${JSON.stringify(closedBoxes)}`);
    await openBar();
    const openBoxes = await gmail.evaluate(`(() => {
      const h = document.querySelector("[data-draftline]").getBoundingClientRect();
      const e = document.getElementById("reply").getBoundingClientRect();
      return { hostBottom: h.bottom, editorTop: e.top };
    })()`);
    assert.ok(openBoxes.editorTop >= openBoxes.hostBottom - 1, `bar overlapped editor: ${JSON.stringify(openBoxes)}`);
    await gmail.click('button[aria-label="Close (Esc)"]');
    assert.equal(await barOpen(), false, "Close button closes the bar");
  });

  await test("follows Gmail's dark theme and fits a small window", async () => {
    await gmail.size(1280, 860, "dark");
    await fresh("?dark");
    await openBar();
    await draft("say yes");
    assert.equal(await gmail.evaluate(`${gmail.find(".bar")}.dataset.theme`), "dark");
    await gmail.shot("gmail-dark");
    await gmail.size(520, 640); // the reply box is about 250px wide here
    await sleep(300);
    const box = await gmail.evaluate(`(() => {
      const bar = ${gmail.find(".bar")};
      const r = bar.getBoundingClientRect();
      const outside = [...bar.querySelectorAll("button, textarea")].filter((n) => n.getClientRects().length)
        .filter((n) => n.getBoundingClientRect().right > r.right + 1 || n.getBoundingClientRect().left < r.left - 1);
      return { left: r.left, right: r.right, frame: document.querySelector("form.M9").getBoundingClientRect().right, outside: outside.length };
    })()`);
    assert.equal(box.outside, 0, "a control spills out of the bar");
    assert.ok(box.right <= box.frame + 1, `bar wider than the reply box: ${JSON.stringify(box)}`);
    await gmail.shot("gmail-narrow");
    await gmail.size(1280, 860);
  });

  await test("settings page in dark and on a narrow screen", async () => {
    await options.call("Page.bringToFront");
    await options.size(1100, 820, "dark");
    await options.evaluate(`document.getElementById("options").open = true`);
    await sleep(300);
    await options.shot("options-dark-open", { full: true });
    await options.size(360, 740);
    await sleep(300);
    const [overflow, edge] = await options.evaluate(`(() => {
      const root = document.documentElement;
      const widest = Math.max(...[...document.querySelectorAll("main *")].map((n) => n.getBoundingClientRect().right));
      return [root.scrollWidth - root.clientWidth, widest - root.clientWidth];
    })()`);
    assert.ok(overflow <= 0 && edge <= 0, `sideways scroll of ${overflow}px, content past the edge by ${edge}px`);
    await options.shot("options-narrow", { full: true });
    await options.size(1100, 820);
  });

  console.log("Keys and services");
  for (const [name, key, host, header] of [
    ["Anthropic", "sk-ant-test-not-a-real-key", "api.anthropic.com", "x-api-key"],
    ["Google Gemini", "AQ.TestNotARealKey", "generativelanguage.googleapis.com", "x-goog-api-key"],
    ["OpenRouter", "sk-or-test-not-a-real-key", "openrouter.ai", "authorization"],
  ]) {
    await test(`${name}: paste the key and write`, async () => {
      const [tone, text] = await connectFromOptions({ key });
      assert.equal(tone, "good", text);
      assert.equal(await heading(), `Ready to write with ${name}`);
      await gmail.call("Page.bringToFront");
      await fresh();
      await openBar();
      await draft("say yes");
      assert.match(await editorText(), /Thursday after lunch/);
      assert.equal(lastPost().host, host);
      assert.ok(lastPost().headers[header].endsWith(key));
    });
  }

  await test("picking a model from another connected service switches to it", async () => {
    await options.call("Page.bringToFront");
    assert.equal(await options.evaluate(`document.querySelectorAll("#model-select optgroup").length`), 4);
    await choose("openai\ngpt-6-luna");
    await options.until(`document.getElementById("connection").textContent.endsWith("OpenAI")`);
    await gmail.call("Page.bringToFront");
    await fresh();
    await openBar();
    await draft("say yes");
    assert.equal(lastPost().host, "api.openai.com");
    assert.equal(lastPost().body.model, "gpt-6-luna");
  });

  await test("removing a key falls back to another one", async () => {
    await options.call("Page.bringToFront");
    await options.clickPage("#remove");
    await options.until(`!document.getElementById("connection").textContent.endsWith("OpenAI")`);
    assert.equal(await options.evaluate(`document.querySelectorAll("#model-select optgroup").length`), 3);
    assert.equal(await inWorker(extensionId, `D.store.keys().then((k) => "openai" in k)`), false);
  });

  await test("an unfamiliar key asks which service it's for", async () => {
    await options.clickPage("#add");
    await options.clickPage("#key");
    await options.type("abc123-not-a-real-key");
    await options.until(`!document.getElementById("providers").hidden`);
    await options.shot("options-unknown-key");
    await options.evaluate(`document.getElementById("status").textContent = ""; delete document.getElementById("status").dataset.tone`);
    await options.clickPage("#submit");
    assert.match((await status())[1], /Choose which service/);
    await options.clickPage('input[value="openai"]');
    await options.evaluate(`document.getElementById("status").textContent = ""; delete document.getElementById("status").dataset.tone`);
    await options.clickPage("#submit");
    assert.equal((await status())[0], "good");
    assert.equal(await heading(), "Ready to write with OpenAI");
  });

  await test("switching 'keep my keys' off moves them out of permanent storage", async () => {
    await options.evaluate(`document.getElementById("options").open = true`);
    await options.clickPage("#remember");
    await sleep(300);
    assert.equal(await inWorker(extensionId, `chrome.storage.local.get("keys").then((v) => v.keys === undefined)`), true);
    assert.equal(await inWorker(extensionId, `chrome.storage.session.get("keys").then((v) => Boolean(v.keys.openai))`), true);
  });

  await test("saves your writing preferences and uses them", async () => {
    await options.clickPage("#name");
    await options.type("Sam Rivera");
    await options.clickPage("#style");
    await options.type("No exclamation marks.");
    await sleep(700);
    await gmail.call("Page.bringToFront");
    await fresh("?popup");
    await openBar();
    await draft("say hi");
    const sent = JSON.stringify(lastPost().body);
    assert.match(sent, /No exclamation marks/);
    assert.match(sent, /Sam Rivera/);
  });

  await test("erase everything removes keys and preferences", async () => {
    await options.call("Page.bringToFront");
    await options.evaluate(`document.getElementById("options").open = true`);
    await options.clickPage("#erase");
    await options.clickPage(".destructive");
    await options.until(`document.getElementById("ready")?.hidden === true && !document.getElementById("connect").hidden`);
    assert.equal(await inWorker(extensionId, `Promise.all([chrome.storage.local.get(null), chrome.storage.session.get(null)]).then((v) => JSON.stringify(v))`), "[{},{}]");
  });

  console.log("Reloading the extension");
  await test("a reload with Gmail open swaps in one working button", async () => {
    await gmail.call("Page.bringToFront");
    await fresh();
    await gmail.evaluate(`document.querySelector("[data-draftline]").dataset.old = "yes"`);
    await browser.load(); // loading the same folder again is what the Reload button does
    await sleep(1500);
    await gmail.call("Page.bringToFront");
    await gmail.until(`[...document.querySelectorAll("[data-draftline]")].map((h) => h.dataset.old ?? "new").join() === "new"`, "one new button");
    await gmail.click(".pill");
    await gmail.wait(".setup", "Add your API key");
    await gmail.press("Escape");
    assert.equal(await barOpen(), false, "Escape still closes after reload");
  });

  await test("no script errors along the way", async () => {
    // Mock error replies log failed requests; anything else is a bug.
    assert.deepEqual(browser.problems.filter((text) => !/Failed to load resource/.test(text)), []);
  });
} finally {
  await browser.close();
  const failed = results.filter((passed) => !passed).length;
  console.log(`\n${results.length - failed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
}
