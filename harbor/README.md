# Telegram Web + Plugins

Telegram in your browser: the open-source web client Telegram runs at web.telegram.org/k, with plugins added.
This is an unofficial build, made from [this repository](https://github.com/carlosalaniz/tweb) on your machine.

## Set it up

1. Open it on a **secure address** (Harbor's secure LAN address, Tailscale or a domain). Over plain http Telegram's
   encryption does not work in a browser, so the app cannot sign in.
2. Sign in as on any Telegram client: scan the QR code with your phone, or type your number.
3. **Settings → Plugins** lists the plugins' settings. *AI Translate* needs an API key from
   [OpenRouter](https://openrouter.ai/keys).

## Good to know

- **Where your data is:** in the browser. Your sign-in, settings and OpenRouter key are never stored on this machine,
  and the server only hands out the app's files. Another browser, or another address of this app, signs in on its own.
- **Who it talks to:** your browser connects to Telegram directly. AI Translate sends the text to translate to
  OpenRouter, and with it the chat's latest messages as context: 10 unless you change it in its settings.
- **Telegram lists it** under Settings → Devices, where you can end the session.
- **Updates:** every commit to the repository is a new version. The install and each update build the app from source,
  which takes a few minutes and about 4 GB of memory.
