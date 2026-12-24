# Draftline for Gmail

Click **Write for me** in a reply or new message, say what you want in a few words, and press Enter. The email is written straight into the message. It uses your own API key, so you pay your provider for what you use, and there’s no Draftline account or server.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder. If Draftline is already there, click its reload icon.
3. On the settings page, paste your API key and click **Connect**.
4. Reload Gmail.

Draftline needs Chrome 124 or newer. Chrome loads it straight from this folder, so keep the folder where it is.

## Using it

Open it with the button or **Alt+Shift+D** (⌥⇧D on a Mac). Change the shortcut at `chrome://extensions/shortcuts`.

| You do | It does |
| --- | --- |
| Type a few words, press Enter | Writes the email |
| Press Enter with the box empty, in a reply | Writes a short reply that doesn’t commit you to anything |
| Press Enter after typing rough notes in the message | Turns them into a clean email |
| Click **Shorter**, **More formal** or **Friendlier** | Rewrites the draft |
| Type a change, such as “mention Friday” | Rewrites the draft with that change |
| Click **Undo** | Puts back what was there before |
| Press Esc | Stops writing, then closes |

Your signature and the quoted thread stay as they are. An empty subject gets a suggested one; a subject you wrote is left alone. If the model needs a detail it doesn’t have, it leaves a blank such as `[date]` and selects it so you can type over it. Draftline never sends an email.

## Keys and models

Paste a key and Draftline recognises the service:

| Service | Where to get a key | Model it picks first |
| --- | --- | --- |
| OpenAI | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | `gpt-6.1-terra` |
| Anthropic | [platform.claude.com/settings/keys](https://platform.claude.com/settings/keys) | `claude-opus-5-6` |
| Google Gemini | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | `gemini-3.8-flash` |
| OpenRouter | [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys) | `openai/gpt-6.1-terra` |

You can change the model in settings. Smaller models are faster and cheaper, and they’re usually fine for email. If you connect more than one service, all their models are in the same list.

For Anthropic’s Claude Opus 5 and Sonnet 5.5 and 5.6 families, Draftline turns on Anthropic’s server-side fallback: if a safety filter stops a harmless email, another Claude model writes it in the same request. Some newer Claude models require 30-day data retention, so a zero-retention organization may need to choose a different one.

**Your own server** works if it speaks the OpenAI chat format. For Ollama, set `OLLAMA_ORIGINS=chrome-extension://*` before starting it, then use `http://localhost:11434/v1`. Plain `http` is only accepted for this computer.

## Privacy

- **In a reply, the conversation is sent** so the model can answer it: up to six visible messages, the recipients’ names and the subject. Click the **Thread** chip to leave it out for one email, or turn it off under Options. Attachments are never sent.
- Each request also carries what you typed (in the box and in the message), plus the tone, length, name and writing notes from Options.
- Requests go from your browser to the provider you chose. OpenAI requests ask for `store: false`. The provider’s own data rules apply.
- Keys are stored in this Chrome profile, unencrypted like other extension storage, and are never synced. Gmail pages and Draftline’s Gmail scripts can’t read them. Untick **Keep my keys after Chrome restarts** to hold them in memory only.
- Set a spending limit with your provider. Anyone with access to your Chrome profile can use a saved key.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| No button in Gmail | Reload the tab. |
| “Draftline was updated” | Reload the tab. |
| The key wasn’t accepted | Copy it again. Check it hasn’t been revoked. |
| Out of credit | Add credit at your provider. A ChatGPT or Claude chat subscription doesn’t include API use. |

Draftline finds Gmail’s message boxes by the page’s structure, which Google can change without notice. If the button disappears or replies stop reading the thread, [content/gmail.js](content/gmail.js) is the file to fix.

## Working on it

There’s no build step and there are no dependencies.

```bash
node --test test/unit.test.mjs
```

```bash
node test/e2e.mjs
```

The second command needs Google Chrome and `openssl`. It loads the real extension into headless Chrome with every provider and Gmail replaced by a local mock, so it needs no key and costs nothing. Add `SHOTS=/some/folder` in front to save screenshots. On Linux or Windows, set `CHROME` to the browser’s path.

| Folder | Contents |
| --- | --- |
| `background.js` | Holds the keys and talks to providers |
| `lib/` | Providers, prompt, reply parsing, storage |
| `content/` | Gmail integration |
| `ui/` | The button and the bar |
| `options/` | The settings page |
| `test/` | Unit and browser tests |

## Packaging for Chrome Web Store

```bash
npm run pack
```

This creates `dist/draftline-1.1.0.zip` containing only the extension files (`manifest.json`, `background.js`, `content/`, `icons/`, `lib/`, `options/`, `ui/`). See [PRIVACY.md](PRIVACY.md) for the privacy policy text you can link in your store listing.
