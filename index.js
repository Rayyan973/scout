// ============================================================
// index.js — Entry point. Run this with: node index.js
// ============================================================
// This file starts the WhatsApp connection and wires together
// the three main pieces:
//   1. Baileys  — connects to WhatsApp Web
//   2. sheets.js — reads/writes Google Sheets
//   3. agent.js  — uses Claude AI to infer branch
// ============================================================

const { makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys')
const { Boom } = require('@hapi/boom')
const { appendMember, memberExists, updateMemberBranch } = require('./sheets')
const { inferBranch } = require('./agent')

// This function is the heart of the app.
// It creates a WhatsApp connection and sets up event listeners.
async function startBot() {
  // --- AUTH STATE ---
  // Baileys saves your login session to a folder called "auth_info".
  // This means you only need to scan the QR code ONCE.
  // After that, the session is loaded from disk automatically.
  const { state, saveCreds } = await useMultiFileAuthState('auth_info')

  // --- CREATE THE SOCKET ---
  // "Socket" here means the live connection to WhatsApp's servers.
  // Think of it like opening WhatsApp Web in a browser tab.
  const sock = makeWASocket({
    auth: state,
    // This tells Baileys not to print every single message to the console.
    // Set to true if you want verbose debug output.
    printQRInTerminal: true,
  })

  // --- SAVE CREDENTIALS WHENEVER THEY CHANGE ---
  // WhatsApp rotates its session keys periodically.
  // This listener makes sure the new keys get saved to disk.
  sock.ev.on('creds.update', saveCreds)

  // --- HANDLE CONNECTION CHANGES ---
  // This fires when the connection opens, closes, or errors.
  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update

    if (qr) {
      // A QR code is shown in the terminal when the app first runs.
      // Open WhatsApp on your phone → Linked Devices → Link a Device → scan it.
      console.log('\n📱 Scan the QR code above with WhatsApp to log in.\n')
    }

    if (connection === 'close') {
      // Figure out WHY it disconnected.
      const reason = new Boom(lastDisconnect?.error)?.output?.statusCode

      if (reason === DisconnectReason.loggedOut) {
        // The account was logged out (e.g. manually unlinked from phone).
        // Delete the auth_info folder and restart to re-scan QR.
        console.error('❌ Logged out. Delete the auth_info folder and restart.')
      } else {
        // Any other disconnect (network blip, timeout, etc.) — just reconnect.
        console.log('🔄 Connection closed. Reconnecting...')
        startBot()
      }
    }

    if (connection === 'open') {
      console.log('✅ Connected to WhatsApp!')
    }
  })

  // --- THE MAIN EVENT LISTENER ---
  // This fires whenever someone joins or leaves a group.
  // event.action can be: 'add', 'remove', 'promote', 'demote'
  sock.ev.on('group-participants.update', async (event) => {
    // We only care about people joining ('add'), not leaving
    if (event.action !== 'add') return

    console.log(`\n👥 New member(s) detected in group: ${event.id}`)

    // Fetch the group's metadata so we can get its name
    // (group ID looks like: 1234567890-1234567890@g.us)
    let groupMeta
    try {
      groupMeta = await sock.groupMetadata(event.id)
    } catch (err) {
      console.error('Could not fetch group metadata:', err.message)
      return
    }

    const groupName = groupMeta.subject // e.g. "CBIT Students 2024"

    // Loop through all the participants who just joined
    // (Usually just one person, but could be multiple if an admin added several)
    for (const participantJid of event.participants) {
      // A JID (Jabber ID) looks like: "919876543210@s.whatsapp.net"
      // We extract just the phone number part
      const phone = participantJid.split('@')[0]

      // Try to get the person's display name from WhatsApp
      // This often fails or returns null — that's okay
      let displayName = null
      try {
        const contact = sock.store?.contacts?.[participantJid]
        displayName = contact?.name || contact?.notify || null
      } catch {
        // No name available — we'll just leave it blank
      }

      console.log(`  ➕ New member: ${displayName || '(no name)'} | Phone: ${phone} | Group: ${groupName}`)

      // Check if this person is already in the sheet
      // (They might be in one college group and one common group — don't duplicate)
      const alreadyExists = await memberExists(phone)
      if (alreadyExists) {
        console.log(`  ℹ️  Already in sheet, skipping.`)
        continue
      }

      // --- STEP 1: Write the basic data to the sheet immediately ---
      await appendMember({
        phone,
        name: displayName || '',
        group: groupName,
        branch: '',           // will be filled in by the AI agent
        confidence: '',
        verified: '❔',
        dateJoined: new Date().toLocaleDateString('en-IN'),
      })

      // --- STEP 2: Run the AI enrichment agent in the background ---
      // We don't await this — it runs separately so the bot doesn't
      // slow down while waiting for the AI to finish searching.
      enrichMemberBranch(phone, displayName, groupName)
    }
  })
}

// This function calls the AI agent and then updates the sheet with the result.
// It's separate so it can run asynchronously (in the background).
async function enrichMemberBranch(phone, name, groupName) {
  // Only attempt enrichment if we have at least a name to search with
  if (!name || name.trim() === '') {
    console.log(`  ⚠️  No name available for ${phone}, skipping AI enrichment.`)
    return
  }

  console.log(`  🤖 Running AI enrichment for ${name}...`)

  try {
    const result = await inferBranch(name, groupName)

    if (result.branch) {
      console.log(`  ✅ Branch found: ${result.branch} (${result.confidence}) — ${result.source}`)
      await updateMemberBranch(phone, result.branch, result.confidence, result.source)
    } else {
      console.log(`  ➖ No branch found for ${name}`)
      await updateMemberBranch(phone, '', 'UNRESOLVED', '')
    }
  } catch (err) {
    console.error(`  ❌ AI enrichment failed for ${name}:`, err.message)
  }
}

// --- START THE BOT ---
startBot()
