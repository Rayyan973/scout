// ============================================================
// sheets.js — All Google Sheets read/write logic lives here
// ============================================================
// This file exports three functions:
//   appendMember()       — adds a new row for a new member
//   memberExists()       — checks if a phone number is already in the sheet
//   updateMemberBranch() — updates the branch/confidence after AI enrichment
// ============================================================

const { GoogleSpreadsheet } = require('google-spreadsheet')
const { JWT } = require('google-auth-library')
require('dotenv').config()

// --- COLUMN HEADERS ---
// These must match EXACTLY what you put as headers in Row 1 of your Google Sheet.
// Go to your sheet and type these in cells A1 through H1.
const HEADERS = {
  PHONE: 'Phone',
  NAME: 'Name',
  COLLEGE: 'College',       // inferred from group name
  GROUP: 'Group',           // the exact WhatsApp group name
  BRANCH: 'Branch',
  CONFIDENCE: 'Confidence',
  SOURCE: 'Source',
  DATE_JOINED: 'Date Joined',
  VERIFIED: 'Verified',
}

// --- CONNECT TO THE SHEET ---
// This creates a connection to your specific Google Sheet.
// It's called every time we need to read or write, so it's a helper function.
async function getSheet() {
  // Create a JWT (JSON Web Token) auth object using your service account credentials.
  // These values come from the credentials.json file you download from Google Cloud.
  const auth = new JWT({
    email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'), // fix escaped newlines
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  })

  // SHEET_ID is the long string in your Google Sheet's URL:
  // https://docs.google.com/spreadsheets/d/THIS_PART_HERE/edit
  const doc = new GoogleSpreadsheet(process.env.SHEET_ID, auth)

  // Load the document metadata (sheet names, dimensions, etc.)
  await doc.loadInfo()

  // Use the first sheet (index 0). If you named your sheet "Members",
  // you could also do: doc.sheetsByTitle['Members']
  return doc.sheetsByIndex[0]
}

// --- INFER COLLEGE FROM GROUP NAME ---
// The WhatsApp group name usually contains the college name.
// This function tries to extract it cleanly.
// Example: "CBIT Students 2024" → "CBIT"
// You can expand this mapping for all your colleges.
function inferCollege(groupName) {
  if (!groupName) return ''

  // Common group = no specific college
  const commonKeywords = ['common', 'general', 'all', 'community', 'main']
  const lower = groupName.toLowerCase()
  if (commonKeywords.some(k => lower.includes(k))) return 'Common'

  // Otherwise return the group name as-is and let it serve as the college identifier.
  // You can refine this with a manual mapping if needed:
  // const collegeMap = { 'CBIT': 'CBIT', 'VJIT': 'VJIT', ... }
  return groupName.replace(/students?/i, '').replace(/\d{4}/g, '').trim()
}

// --- APPEND A NEW MEMBER ROW ---
// Called immediately when a new person joins, before AI enrichment.
async function appendMember({ phone, name, group, branch, confidence, verified, dateJoined }) {
  try {
    const sheet = await getSheet()

    await sheet.addRow({
      [HEADERS.PHONE]: phone,
      [HEADERS.NAME]: name,
      [HEADERS.COLLEGE]: inferCollege(group),
      [HEADERS.GROUP]: group,
      [HEADERS.BRANCH]: branch,
      [HEADERS.CONFIDENCE]: confidence,
      [HEADERS.SOURCE]: '',
      [HEADERS.DATE_JOINED]: dateJoined,
      [HEADERS.VERIFIED]: verified,
    })

    console.log(`  📝 Appended ${phone} to sheet.`)
  } catch (err) {
    console.error('  ❌ Failed to append to sheet:', err.message)
  }
}

// --- CHECK IF A MEMBER ALREADY EXISTS ---
// Reads all rows and checks if the phone number is already there.
// This prevents duplicates when someone is in both a college group and a common group.
async function memberExists(phone) {
  try {
    const sheet = await getSheet()

    // Load all rows from the sheet
    const rows = await sheet.getRows()

    // Check if any row has a matching phone number
    return rows.some(row => row.get(HEADERS.PHONE) === phone)
  } catch (err) {
    console.error('  ❌ Failed to check sheet for existing member:', err.message)
    return false // If we can't check, assume they don't exist and let it append
  }
}

// --- UPDATE BRANCH AFTER AI ENRICHMENT ---
// Finds the row with the matching phone number and fills in the branch data.
async function updateMemberBranch(phone, branch, confidence, source) {
  try {
    const sheet = await getSheet()
    const rows = await sheet.getRows()

    // Find the row that belongs to this phone number
    const row = rows.find(r => r.get(HEADERS.PHONE) === phone)

    if (!row) {
      console.error(`  ❌ Could not find row for phone: ${phone}`)
      return
    }

    // Update the cells
    row.set(HEADERS.BRANCH, branch)
    row.set(HEADERS.CONFIDENCE, confidence)
    row.set(HEADERS.SOURCE, source)

    // Save changes back to the sheet
    await row.save()

    console.log(`  📝 Updated branch for ${phone}: ${branch} (${confidence})`)
  } catch (err) {
    console.error('  ❌ Failed to update branch in sheet:', err.message)
  }
}

module.exports = { appendMember, memberExists, updateMemberBranch }
