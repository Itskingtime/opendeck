# OpenDeck

One desktop app for every AI model on OpenRouter. Bring your own key.

## [⬇ Download OpenDeck for Windows](https://github.com/Itskingtime/opendeck/releases/latest/download/OpenDeck-Setup.exe)

One installer, about 150 MB, for Windows 10 and 11 (64-bit). **You don't need Node.js, npm or anything else.**
The green **Code** button (Download ZIP or clone) gives you the source code, not the app.

1. Click the download link above, then run `OpenDeck-Setup.exe`. Windows may say "Windows protected your PC" because
   the installer is not signed: click **More info**, then **Run anyway**.
2. Make a key at <https://openrouter.ai/settings/keys> and add some credit to your OpenRouter account.
3. Paste the key on the first screen.

![The first screen asks for your key](docs/screenshots/setup.png)

Prefer the terminal? With the [GitHub CLI](https://cli.github.com), this saves the installer to the current folder:

```powershell
gh release download --repo Itskingtime/opendeck --pattern "OpenDeck-Setup.exe"
```

## What it does

- Chat with any model on OpenRouter.
- A Models page with prices and speed, and side-by-side compare.
- Each reply shows its cost and speed.
- Tools the AI can use: files, a terminal and web search. Projects and MCP servers.
- Take control: the AI can use the mouse and keyboard, only when you switch it on.

![A chat in OpenDeck](docs/screenshots/chat.png)

![The Models page](docs/screenshots/models.png)

## Costs

You pay OpenRouter directly. OpenDeck adds nothing. Web search costs about $0.007 a search.

## Privacy

- Your keys are stored encrypted with your Windows account in `%APPDATA%\OpenDeck\keys.json`.
- Your chats stay in `%APPDATA%\OpenDeck`.
- The app talks only to OpenRouter (and DeepSeek, if you add that key), the sites the AI reads for you, and MCP
  servers you add. When a web search falls back, it goes to DuckDuckGo.
- What you send to a model goes to OpenRouter and to the company that runs the model.
- Commands the AI runs, and pages shown in the preview panel, can also reach the web.
- No telemetry.

## Optional DeepSeek key

Add a DeepSeek key in Settings > Keys to use DeepSeek's own API and DeepSeek Search.

## MCP servers

OpenDeck itself needs no Node.js. Only MCP servers that are started with `npx` do.

## For developers: build from source

Only needed to change the code. To use OpenDeck, download the installer at the top of this page.

You need Windows and Node 24.

```powershell
npm ci
```

Copy `.env.example` to `.env` and add your key, or leave it empty and use the setup screen.

```powershell
npm run dev
```

- `npm run check` runs the type check and the unit tests.
- `npm run test:e2e` drives the real app. It needs a key in `.env` and spends a few cents. The `stage7` tests
  move the real mouse, so don't touch the mouse or keyboard while they run.
- `npm run dist` builds the installer into `release/`.

## Not affiliated

OpenDeck is not affiliated with OpenRouter, DeepSeek or any model maker. Their names belong to their owners.
Another project called OpenDeck (Stream Deck software) is not related.

## License

MIT, see [LICENSE](LICENSE). Fonts: Geist and Geist Mono, SIL Open Font License 1.1. The licenses of everything
the app ships with are in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
