# Set up WhatsApp Community Tracker

Use a dedicated account in groups whose members have agreed to tracking. The bot watches **all** groups on the linked account. Restrict sheet access, set a retention period and arrange manual removal of expired records. Review the optional search settings separately.

## 1. Install the project

Install [Node.js](https://nodejs.org/) 22.18 or newer, npm and Git. Open a terminal in the project root.

```sh
node --version
npm ci
npm run check
npm test
```

The offline tests use synthetic events. They do not require a sheet, a linked device or an API key.

## 2. Prepare Google Sheets

1. Create a private [spreadsheet](https://sheets.google.com). Use a dedicated first tab with a simple title such as **Members**.
2. Paste this tab-separated line into A1. Check that Verified lands in I1.

   ```text
   Phone	Name	College	Group	Branch	Confidence	Source	Date Joined	Verified
   ```

3. Set column A to Plain text. Keep one continuous table. The tracker writes phone digits without a plus sign. Copy the spreadsheet ID between `/d/` and `/edit` in its URL.
4. In [Google Cloud Console](https://console.cloud.google.com), select or create a project and enable **Google Sheets API**. Under **IAM & Admin → Service Accounts**, create a service account. It needs access to this sheet. Leave project-wide roles empty.
5. Under the account's **Keys** tab, create a JSON key if your organization permits it. Store the download privately **outside the project**. Share the sheet with its `client_email` as an Editor.

## 3. Configure the tracker

```sh
cp -n .env.example .env
chmod 600 .env
```

Open `.env` locally and fill in these settings.

| Variable | Value |
| --- | --- |
| `SHEET_ID` | Spreadsheet ID only |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Service account's `client_email` |
| `GOOGLE_PRIVATE_KEY` | Quoted `private_key` value from the JSON file, including the BEGIN and END lines and literal `\n` escapes, without the trailing comma |
| `ENABLE_ENRICHMENT` | Leave `false` for tracking alone |
| `ANTHROPIC_API_KEY` | Required only when enrichment is enabled |
| `ANTHROPIC_MODEL` | Defaults to `claude-sonnet-4-6` |

Keep the JSON key, `.env`, login QR and `auth_info/` private. Never paste them in logs or commit them. Restrict access to the machine running the tracker.

### Optional branch search

Enable only after obtaining permission for third-party search and approving API costs. Set `ENABLE_ENRICHMENT=true`, supply a key from [Anthropic Console](https://console.anthropic.com/settings/keys) and restart. Choose a model with [web search support](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool).

The bot sends the contact name and inferred college to Claude. The college is derived from the group subject and may retain parts of it. Queries may reach public search services. The request allows up to three web searches. Blank names, common groups, missing college names and phone-like inputs skip the external search. Enabling this later does not backfill existing rows.

The tracker accepts a branch only with HIGH or LOW confidence and a URL returned by search. A matching URL cannot establish identity or accuracy. Check the source and confirm with the person before relying on the result.

## 4. Link and test

Run `npm start` or `node index.js` in an interactive terminal. Open **Linked Devices → Link a Device** on the phone and scan the QR. Wait for **Connected to WhatsApp!**. The session is stored in `auth_info/`.

With permission, use a test group and a consenting participant. Confirm that one new join creates one row and a second join by the same phone leaves the first row unchanged. Only events received while connected are handled. Stop with Ctrl+C.

To keep it running after pairing, you can use an existing PM2 installation. Stop the foreground instance first.

```sh
pm2 start index.js --name wa-tracker --stop-exit-codes 1
pm2 status
pm2 logs wa-tracker
pm2 stop wa-tracker
```

Run only one instance. Keep the project directory as the working directory. Re-link interactively when needed.

## 5. Read and maintain the sheet

| Column | Interpretation |
| --- | --- |
| Phone | First observed phone number, stored as text |
| Name | Available contact name or nickname, possibly blank |
| College | Group subject with student labels and years removed, or Common for general groups |
| Group | Exact group subject at the first recorded join |
| Branch | Suggested academic branch, blank if unavailable |
| Confidence | HIGH or LOW for a suggestion, UNRESOLVED for an inconclusive result, blank if disabled, unnamed, pending or failed |
| Source | Search result URL for manual review |
| Date Joined | Date recorded in Asia/Kolkata using the en-IN locale |
| Verified | ❔ pending review, ✅ confirmed or ❌ rejected manually |

The tracker updates only E–G and skips rows already marked reviewed or containing a branch. Pause it before rearranging rows. Delete records manually according to the agreed retention period. Leaving a group does not erase a row.

## Troubleshooting

- **No QR** — An existing session may already be linked. For a logged-out session, stop the tracker, check **Linked Devices** and move the stale `auth_info/` directory to a secure location outside the project before pairing again. A replaced session can also mean another instance is running.
- **Missing rows** — Check the first tab, A1 through I1, spreadsheet ID, API enablement and Editor access. An unmapped linked ID is skipped. If the sheet was unavailable or the append response was lost, inspect the row before manually entering a missing member.
- **No branch** — Check whether a name and specific college were available. Check the opt-in setting, model, search access and API billing. Search failures leave the basic record intact.
- **Disconnects** — Temporary closes retry with a delay of one to thirty seconds. A logout or replaced session stops automatic reconnection.
