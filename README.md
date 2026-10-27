# WhatsApp Community Tracker

Record new WhatsApp group joins in the first tab of a private Google Sheet. The tracker keeps the first group and join date for each phone. An optional Claude web search can suggest a student's academic branch for manual review.

**Use a dedicated linked account with permission to process every group it joins.** The tracker listens across the account. It stores names, phones and group names in Sheets. Agree on who can access the sheet and when to delete rows before linking. Search is off by default.

## Run locally

Use Node.js 22.18 or newer, npm and Git. The lockfile includes a Git dependency. Run these commands from the project root.

```sh
npm ci
npm run check
npm test
cp -n .env.example .env
chmod 600 .env
```

Follow [the setup guide](SETUP.md) to create the sheet, grant the service account access and fill in `.env`. Then run the bot in a private interactive terminal.

```sh
npm start
```

Scan the QR through WhatsApp's **Linked Devices**. Keep the terminal open. Use Ctrl+C to stop. Subsequent runs reuse `auth_info/`. No separate build step is required.

## What gets recorded

For example, if two new numbers join **CBIT Students 2024**, the tracker appends two rows with **CBIT** in College and the original subject in Group. A repeat join in a second group adds no row. A contact without a known name has a blank Name. With search enabled, the named member's branch, confidence and source may arrive later. Verified stays ❔ until a person reviews it.

- Only new `add` events count. Existing members, departures and role changes are ignored. Date Joined is the event processing date in Asia/Kolkata.
- A phone must be available directly or via the group's mapping for a WhatsApp linked ID. Unmapped IDs are skipped. A name may be a nickname or a saved contact label.
- Use **one running instance per sheet**. Overlapping joins for the same number share an in-process write. Lookups read the sheet, so this suits small groups. Sheets has no uniqueness constraint. Avoid sorting or deleting rows during updates.
- A failed read prevents the append. Transient reads get up to three attempts. A lost append response can mean the write succeeded. Check the sheet before manual recovery. There is no durable event queue, automatic backfill or deletion on leave.

## Offline verification

`npm run check` parses all six runtime and experiment scripts. `npm test` runs Node's built-in tests without credentials. The tests intercept the Sheets HTTP client and simulate WhatsApp, Claude, SearXNG, TinySearch and Ollama. No real accounts are contacted.

On Node 24.18.0, 16 tests passed. The join scenario wrote two rows before search finished, updated only E–G of the named member and ignored a replay. Twenty concurrent events for one phone produced one lookup and one append. The tests also cover failed reads, lost replies, malformed search results, manual verification and reconnection. Live pairing, Google permissions and search accuracy remain unverified.

## Separate search experiments

The scripts under `scoutr/` are independent of the tracker. Run them only with authorized inputs. They send the supplied name and college to a search service and search excerpts to an OpenAI-compatible Ollama endpoint. The search service may contact public sites. Neither script writes to Sheets.

```sh
node scoutr/testSearXNG.js "Example Student" "Example College"
node scoutr/testTinySearch.js "Example Student" "Example College"
```

The defaults are `http://127.0.0.1` on ports 8888 for SearXNG, 8001 for TinySearch and 11434 for Ollama. Set `SEARXNG`, `TINYSEARCH` or `OLLAMA` in the shell to change a base URL. Set `OLLAMA_MODEL` to change `llama3.1:8b`. SearXNG needs JSON search enabled. TinySearch must return an `answer` from `POST /research`.
