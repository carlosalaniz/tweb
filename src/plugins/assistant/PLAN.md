# Assistant plugin: plan

**What:** a cloud companion is its own device of your Telegram account, approved from the browser, indexes the chats you pick, and answers through a chat window in tweb and through MCP.
**Status (2026-12-23):** milestone 1 is written and tested against a stand-in for Telegram. It has not been connected to a real account yet. Carlos accepted Risk 1.

## Run it locally

1. Copy `server/.env.example` to `server/.env` and fill in `api_id` and `api_hash` from my.telegram.org.
2. In `server/`: `docker compose up -d --build`. Without Docker: `npm ci && npm start`; the session then lives in `~/.tweb-assistant`.
3. In the repository root: `pnpm exec vite --config src/plugins/vite.config.ts`. It passes `/assistant` to the companion (`TWEB_ASSISTANT_URL` for another address).
4. In tweb: Settings > Plugins > Assistant.

Checks: `npm test` and `npm run typecheck` in `server/`; the plugin's own tests run with `pnpm exec vitest run src/plugins`.

## Parts

| Part | Where it runs | Job |
|---|---|---|
| Plugin | tweb, in the browser | Connect screen, chat picker, index progress, assistant window |
| Companion | Your server, own container | Telegram session, index jobs, assistant, MCP tools |
| SQLite | Companion's disk | Message text, file list, job progress. The source of truth |
| Qdrant | Local container or any URL | Search vectors. Can be rebuilt from SQLite |
| S3 store | Any S3-compatible URL (optional) | Original files |

SQLite keeps the text so that a new embedding model needs no second read of Telegram.

## Route

- `/assistant/api`: used by the plugin
- `/assistant/mcp`: used by Claude Code and other MCP clients (Streamable HTTP)
- The reverse proxy sends `/assistant` to the companion. Everything else stays on the static site.
- Qdrant, SQLite and S3 are never public.

## Login

1. In tweb you press "Connect this account". The companion asks Telegram for a login, and the browser approves it from the account it is signed in to (`auth.acceptLoginToken`, what a phone does after scanning a QR code).
2. If you have 2FA, Telegram asks for the password on the new device. You type it in the plugin; the companion uses it once and does not store it.
3. Telegram tells the companion which account approved. The first one becomes its owner, and the browser gets an access token. No other account gets in after that.
4. The companion appears in your device list. Removing it there cuts its access.

- Another browser connects the same way. The companion ends that extra login at once and keeps its one device.
- "Disconnect" signs the companion out and frees it for any account. Once chats are indexed it must delete the index too.
- Until the first account connects, whoever opens the page can claim the companion for their own account. They would get nothing of yours, but connect right after you deploy.
- The companion needs its own `api_id` and `api_hash` from my.telegram.org. Telegram's terms require this.
- Library: `@mtcute/node` (MIT). Its published types include QR login, history, message search, downloads and a flood-wait handler.
- tweb can hold several accounts. The plugin shows the companion's data only when the open account is the one that was connected.

## Indexing

- **Pick:** list all chats with type. Message counts take a request per chat, so they come with the estimate. Choose chats, a start date, and whether to include files.
- **Estimate:** show messages, files, storage and embedding cost before starting.
- **Read:** newest first, one chat at a time, saving progress after each page. A restart continues from there. The companion obeys Telegram's wait times.
- **Stay current:** new messages, edits and deletions in chosen chats update the index. After downtime, it catches up.
- **Group:** short messages are joined into conversation windows before embedding. "Yes, 40 each" is useless alone.
- **Remove:** unpicking a chat deletes its text, vectors and files.
- **Never indexed:** secret chats (not visible to other devices), self-destructing media, and chats with content protection on.

### Files

1. File name, type, size and caption are always indexed. This needs no download.
2. Download is opt-in per chat, with a size limit. The original goes to S3 if configured.
3. PDFs: extract the text first. Pages with almost no text go to a vision model.
4. The same file posted in several chats is processed once.

### Search

- Each Qdrant point has a meaning vector and a keyword vector. Both must be set when the collection is created, because adding one later means a full reindex.
- Filters: chat, sender, date, file type.
- "All pricing PDFs" lists every PDF through SQLite filters, then ranks or classifies them. It does not stop at the top 50.
- Vector size is a setting. 3072 dimensions take about 12 KB per vector before overhead, so 1 million vectors need about 12 GB. Start at 1024 (about 4 GB).

## Tools

The assistant window and MCP use the same tools.

| Tool | Does | Asks you first |
|---|---|---|
| `list_chats` | Chats and their index status | No |
| `search_messages` | Search by meaning, keyword and filters | No |
| `find_files` | Complete file lists, such as all pricing PDFs | No |
| `read_messages` | Messages around a result | No |
| `read_file` | Extracted text of a file | No |
| `summarize` | Summary of a chat, period or file, with links to messages | No |
| `download_file` | Save a file, or a zip of several | No |
| `index_chat` | Start, pause or remove a chat | Yes |
| `send_message` and other writes | Later milestone | Always, in the plugin |

Every answer links to its source messages, which open in tweb.

## Code layout

```
src/plugins/assistant/
├── index.ts          # definePlugin
├── settings.ts       # access token (the companion is always at tweb's own address)
├── api.ts companion.ts    # the companion's API, and its state on screen
├── login/ picker/ chat/   # screens
├── contracts.ts      # core members it relies on
└── server/           # companion: own package.json, Dockerfile, compose file
```

- `server/` has its own dependencies. The root `package.json` and lockfile do not change.
- No upstream file changes. `server/` is plain JavaScript with JSDoc types, checked by its own `tsconfig.json`: the root one covers all of `src/`, and would report TypeScript there whenever the server's packages are not installed.
- Server tests are `server/test/*.mjs`, names the root Vitest run does not collect.
- The assistant window is a plugin popup, opened from its page in the Plugins menu (`ctx.settingsPage`). A button elsewhere can come later through a patch.

## Upstream

- The base is `carlosalaniz/tweb`, where the plugins edit no upstream file. The old `tweb-plugins` checkout edits seven and conflicts with upstream in four.
- Tested on 2026-12-23: that repository plus upstream `e37907d1a` merges without conflicts. Patched typecheck, lint, production build and all 76 plugin tests pass. The full suite has no failure that plain upstream does not also have, apart from one test that passed when run again.
- The hourly sync works since 2026-12-23. An automatic merge of a sync pull request has not been seen yet.
- The companion adds no core patches, so it adds no merge conflicts.

## Deployment

The site is packaged for Harbor in `harbor/`. The companion becomes a second service there. That needs outgoing internet (the manifest says `offline` today), storage for SQLite and the session, and an `/assistant` proxy rule in `harbor/nginx.conf`.

## Configuration

Set on the server, never sent back to the browser: Telegram `api_id` and `api_hash`, OpenRouter key, embedding, chat and vision models, Qdrant URL and key, S3 endpoint, bucket and keys.

## Milestones

| # | Build | Done when |
|---|---|---|
| 1 | Companion container, login approved by the browser, chat list | You press Connect, see your chats in the plugin, and it survives a restart |
| 2 | Text indexing for chosen chats, SQLite and Qdrant | One large group indexes fully, resumes after a forced restart, and follows edits and deletions |
| 3 | Search tools over MCP | Claude Code finds a known message in your chats |
| 4 | Assistant window | You ask a question in tweb and get an answer with working message links |
| 5 | Files, S3, PDF text and vision | "Find all pricing PDFs" matches a list checked by hand |
| 6 | Sending and other actions | Nothing is sent without your click |

## Risks

1. **Telegram's terms.** API terms 1.5 prohibit using, accessing or aggregating Telegram data to engage in the "development, enhancement or deployment" of AI. The content licensing terms also name "indexing", and allow exceptions only when all relevant users consent. A private assistant over your own chats is not clearly exempt. The API terms say Telegram can cut off API access if a breach is not fixed within 10 days of notice. An account limit is also possible.
   - https://core.telegram.org/api/terms
   - https://telegram.org/tos/content-licensing
2. **Full account access.** The session file on the server can act as you. Keep it on an encrypted disk with tight permissions. If the server is compromised, remove the device in Telegram.
3. **Other people's messages.** Indexed text goes to the embedding and chat providers. A local embedding model avoids the first.
4. **Instructions hidden in messages.** A message or PDF can try to steer the assistant. Tools are read-only until milestone 6, and writes need a click that the model cannot make.
5. **Rate limits.** Large histories can take long. Milestone 2 measures the real speed on one group before you pick more.

## Needed from Carlos

- `api_id` and `api_hash`, entered on the server and not in chat
