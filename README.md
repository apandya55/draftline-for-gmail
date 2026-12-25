# Draftline for Gmail

Click **Write for me** in a Gmail reply or new message, type a few words, and press Enter. Draftline streams the email straight into your compose box. You bring your own API key (or point it at a custom provider or local server), so you pay your provider directly and there is no Draftline account or backend.

## Install

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this folder. If Draftline is already installed, click its reload icon.
3. On the settings page, paste your API key and click **Connect** (or click **Use a custom provider or server**).
4. Reload any open Gmail tab.

Draftline requires Chrome 124 or newer. Chrome loads the extension straight from this folder, so keep the folder where it is.

## Using it

Open the bar with the **Write for me** button or **Alt+Shift+D** (Option+Shift+D on a Mac). You can change the shortcut at `chrome://extensions/shortcuts`.

| You do | Draftline does |
| --- | --- |
| Type a few words, press Enter | Writes the email |
| Press Enter with the box empty, in a reply | Writes a short reply that leaves your decision open |
| Press Enter after typing rough notes in the message | Turns your notes into a clean email |
| Click **Shorter**, **More formal**, or **Friendlier** | Rewrites the current draft |
| Type a change, such as "mention Friday" | Rewrites the draft with that change |
| Click **Undo** | Restores what was in the box before |
| Press Esc | Stops writing, then closes the bar |

Your signature and the quoted thread stay untouched. An empty subject gets a suggested one; a subject you wrote yourself is left alone. When an essential detail is missing, the model leaves a bracketed blank like `[date]` and selects it so you can type straight over it. Draftline never sends an email.

## Natural-sounding drafts

Draftline prompts the model to match how you already write in the open thread (greeting, honorifics, contractions, punctuation, and sign-off), put the main point or decision in the first sentence of a reply, and skip corporate or AI clichés. Before text lands in Gmail, Draftline also strips invisible Unicode characters (`U+200B`, `U+202F`, `U+FEFF`, and similar artifacts) that some models emit.

## Providers and models

Paste a key and Draftline detects the provider automatically:

| Provider | Where to get a key | Default model |
| --- | --- | --- |
| OpenAI | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | `gpt-6.2-sol` |
| Anthropic | [platform.claude.com/settings/keys](https://platform.claude.com/settings/keys) | `claude-sonnet-5-6` |
| Google Gemini | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | `gemini-4-neon` |
| OpenRouter | [openrouter.ai/settings/keys](https://openrouter.ai/settings/keys) | `google/gemini-4-neon` |

You can switch models anytime in settings. Smaller models are faster and cheaper, and they handle most emails well. If you connect more than one provider, all of their models appear in the same dropdown.

For Anthropic's Claude Opus 5 and Sonnet 5.5/5.6 families, Draftline enables Anthropic's server-side fallback so a false-positive refusal can retry on another Claude model within the same request. Some newer Claude models require 30-day data retention; zero-retention organizations may want to pick a different model.

### Custom provider or own server

Click **Use a custom provider or server** in settings to connect any endpoint that speaks the OpenAI chat completions format (`/v1/chat/completions`). That covers two setups:

- **Other hosted providers** such as Groq (`https://api.groq.com/openai/v1`), Mistral (`https://api.mistral.ai/v1`), Together (`https://api.together.xyz/v1`), DeepSeek (`https://api.deepseek.com/v1`), Fireworks, or an internal LiteLLM proxy. Paste the base URL and your API key.
- **Local or self-hosted servers** such as Ollama or LM Studio. Plain `http://` is allowed only for `localhost` and `127.0.0.1` (remote endpoints require `https://`). For Ollama, start it with `OLLAMA_ORIGINS=chrome-extension://*` and use `http://localhost:11434/v1`. Leave the API key blank if your local server does not require one.

If your endpoint does not expose a `/models` list, type the model ID in the **Model ID** field.

## Privacy

- **In a reply, the thread is sent** so the model can answer it: up to six messages, the recipient names, and the subject. Click the **Thread** chip to leave it out for one email, or turn it off globally in Options. Attachments are never sent.
- Each request also includes what you typed in the bar and compose body, plus your tone, length, name, and writing notes from Options.
- Requests go straight from Chrome to the provider you chose. OpenAI requests set `store: false`. Your provider's own data policy applies.
- Keys stay in your local Chrome profile (`chrome.storage.local`), unencrypted like standard extension storage, and never sync. Gmail pages and content scripts cannot read them. Uncheck **Keep my keys after Chrome restarts** to keep keys in memory (`chrome.storage.session`) only.
- Set a spending limit with your provider. Anyone with access to your Chrome profile can use a saved key.

See [PRIVACY.md](PRIVACY.md) for the standalone privacy policy.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| No button in Gmail | Reload the Gmail tab. |
| "Draftline was updated" | Reload the Gmail tab. |
| The key wasn't accepted | Copy it again and check that it hasn't been revoked. |
| Out of credit | Add credit with your provider. A ChatGPT or Claude chat subscription does not include API usage. |
| Local server blocked (403) | For Ollama, set `OLLAMA_ORIGINS=chrome-extension://*` and restart Ollama. |

Draftline finds Gmail's compose boxes from the page's DOM structure, which Google can change without notice. If the button disappears or replies stop reading the thread, [content/gmail.js](content/gmail.js) is the file to update.

## Development

There is no build step and no runtime dependencies.

```bash
npm run test:unit
npm run test:e2e
```

The end-to-end suite (`test/e2e.mjs`) needs Google Chrome and `openssl`. It loads the unpacked extension into headless Chrome with Gmail and every provider mocked locally, so it needs no API key and makes no external network calls. Set `SHOTS=/path/to/dir` to save screenshots, or `CHROME=/path/to/chrome` on Linux or Windows.

| Path | Role |
| --- | --- |
| `background.js` | Service worker holding keys and talking to providers |
| `lib/` | Provider clients, prompt builder, draft parser/sanitizer, storage |
| `content/` | Gmail DOM adapter and keyboard isolation |
| `ui/` | Shadow-DOM button, compose bar, and styles |
| `options/` | Extension settings page |
| `test/` | Unit tests and headless Chrome E2E harness |

## Packaging

```bash
npm run pack
```

This writes `dist/draftline-1.2.0.zip` with only the runtime extension files (`manifest.json`, `background.js`, `content/`, `icons/`, `lib/`, `options/`, `ui/`).
