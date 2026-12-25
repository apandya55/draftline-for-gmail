# Privacy Policy: Draftline for Gmail

Draftline has no backend server, no account system, no analytics, and no telemetry.

## What data is processed

When you ask Draftline to draft or revise an email inside Gmail, the extension sends only what is needed to generate that draft straight from your browser to the AI provider you configured (OpenAI, Anthropic, Google Gemini, OpenRouter, or a custom OpenAI-compatible provider or local server):

- The instruction you typed in the Draftline bar
- Any rough draft text already in the compose body
- Your writing preferences from Draftline settings (tone, length, name, and writing notes)
- When replying with **Thread** context enabled: the subject, recipient names, and the conversation text of the open thread (excluding attachments)

You can leave out the thread for a single email by clicking the **Thread** chip, or turn it off globally in Options.

## API keys and local storage

- API keys and preferences are stored locally in your Chrome profile (`chrome.storage.local`) and are never synced across devices.
- Storage access is restricted to trusted extension contexts (`TRUSTED_CONTEXTS`), so Gmail pages and content scripts cannot read your keys.
- If you uncheck **Keep my keys after Chrome restarts** in Options, keys are stored only in `chrome.storage.session` and cleared when Chrome closes.
- You can delete all stored keys and preferences at any time using **Erase everything** in Options.

## Third-party providers

Requests go straight from Chrome to your chosen AI provider. OpenAI requests are sent with `store: false`. Your chosen provider's privacy policy and data retention terms apply to requests you send to them.
