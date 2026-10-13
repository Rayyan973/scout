# WhatsApp Community Tracker — Complete Setup Guide

## What This Does

This bot:
1. Connects to WhatsApp using your phone (or a linked device)
2. Watches all your groups for new members joining
3. Immediately logs them to Google Sheets (phone, name, college, date joined)
4. Runs an AI agent in the background to try and find their branch
5. Updates the sheet with branch + confidence level when found

---

## Folder Structure

```
whatsapp-tracker/
├── index.js          ← Main file. Start here.
├── sheets.js         ← All Google Sheets logic
├── agent.js          ← AI branch-finding logic
├── package.json      ← Lists the libraries this project needs
├── .env.example      ← Template for your secrets
├── .env              ← Your actual secrets (you create this)
└── auth_info/        ← Created automatically after first QR scan
```

---

## Step 1 — Install Node.js

Node.js is the runtime that executes JavaScript outside a browser.

1. Go to https://nodejs.org
2. Download the **LTS** version (the left button — "Recommended for most users")
3. Install it like any normal application
4. Verify it worked: open a terminal and run:
   ```
   node --version
   ```
   You should see something like `v20.11.0`

---

## Step 2 — Set Up the Project

Open a terminal, navigate to the project folder, and install dependencies:

```bash
cd whatsapp-tracker
npm install
```

`npm install` reads `package.json` and downloads all the libraries listed there
into a folder called `node_modules`. This might take a minute.

---

## Step 3 — Set Up Google Sheets

### 3a. Create the Sheet

1. Go to https://sheets.google.com and create a new spreadsheet
2. Name it something like "WA Community Members"
3. In **Row 1**, type these headers exactly (one per cell, A1 through I1):
   ```
   Phone | Name | College | Group | Branch | Confidence | Source | Date Joined | Verified
   ```
4. Copy the Sheet ID from the URL:
   ```
   https://docs.google.com/spreadsheets/d/THIS_IS_YOUR_SHEET_ID/edit
   ```

### 3b. Create a Service Account (How the Bot Logs Into Google)

A "service account" is like a bot Google account that your script uses to
read/write the sheet. It doesn't need a real email or password.

1. Go to https://console.cloud.google.com
2. Create a new project (top left dropdown → "New Project")
3. In the search bar, search for **"Google Sheets API"** and click Enable
4. Go to **IAM & Admin → Service Accounts**
5. Click **"Create Service Account"**
   - Name: `wa-tracker-bot` (or anything)
   - Click through the rest with defaults
6. Click on the service account you just created
7. Go to **Keys tab → Add Key → Create New Key → JSON**
8. A `credentials.json` file will download

### 3c. Share the Sheet with the Service Account

1. Open the `credentials.json` file in a text editor
2. Find the `"client_email"` field — it looks like:
   `wa-tracker-bot@your-project-123.iam.gserviceaccount.com`
3. Go back to your Google Sheet
4. Click **Share** (top right)
5. Paste that email address and give it **Editor** access

---

## Step 4 — Set Up Your .env File

1. Copy the example file:
   ```bash
   cp .env.example .env
   ```
2. Open `.env` in a text editor
3. Fill in the values:

**SHEET_ID**: The ID you copied from the Sheet URL

**GOOGLE_SERVICE_ACCOUNT_EMAIL**: The `client_email` from credentials.json

**GOOGLE_PRIVATE_KEY**: The `private_key` from credentials.json.
   - Open credentials.json
   - Find the `"private_key"` field
   - Copy the entire value (including `-----BEGIN RSA PRIVATE KEY-----` etc.)
   - Paste it as the value in .env, keeping the quotes

**ANTHROPIC_API_KEY**: 
   - Go to https://console.anthropic.com/settings/keys
   - Create a new key
   - Paste it in

---

## Step 5 — Run the Bot

```bash
node index.js
```

The first time you run it:
- A QR code will appear in your terminal (made of ASCII characters)
- Open WhatsApp on your phone
- Go to **Settings → Linked Devices → Link a Device**
- Point your phone camera at the QR code in the terminal
- You're connected!

The `auth_info/` folder is now created and stores your session.
Next time you run it, no QR scan needed.

---

## Step 6 — Keep It Running (Optional but Recommended)

If you close the terminal, the bot stops. To keep it running in the background:

```bash
npm install -g pm2
pm2 start index.js --name wa-tracker
pm2 save
```

Useful pm2 commands:
```bash
pm2 status          # see if it's running
pm2 logs wa-tracker # see live console output
pm2 stop wa-tracker # stop it
pm2 restart wa-tracker # restart it
```

---

## How to Read the Sheet

| Column | Meaning |
|--------|---------|
| Phone | Phone number without + (e.g. 919876543210) |
| Name | WhatsApp display name (may be blank/nickname) |
| College | Inferred from group name |
| Group | Exact WhatsApp group name |
| Branch | Found by AI (may be blank) |
| Confidence | HIGH / LOW / UNRESOLVED |
| Source | URL or description of where branch was found |
| Date Joined | Date they joined the group |
| Verified | ❔ = unverified, ✅ = manually confirmed |

For LOW confidence entries, manually check the Source URL and change Verified to ✅ or ❌.

---

## Troubleshooting

**"Cannot find module" error**
→ Run `npm install` again

**QR code not appearing**
→ Delete the `auth_info/` folder and restart

**Sheet not updating**
→ Check that the service account email has Editor access on the sheet
→ Check your SHEET_ID in .env

**AI enrichment not working**
→ Check your ANTHROPIC_API_KEY in .env
→ Make sure you have credits at console.anthropic.com

**Bot disconnects frequently**
→ This is normal on home internet. pm2 auto-restarts it.
