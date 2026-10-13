// ============================================================
// agent.js — AI enrichment agent using Claude API + web search
// ============================================================
// This file exports one function:
//   inferBranch(name, groupName) — searches the web and tries
//   to figure out what branch/department a student is in.
//
// It returns an object like:
//   { branch: "CSE", confidence: "HIGH", source: "linkedin.com/..." }
//   { branch: null, confidence: null, source: null }  ← if nothing found
// ============================================================

require('dotenv').config()

// The Claude model to use. Sonnet is the best balance of speed and quality.
const MODEL = 'claude-sonnet-4-20250514'

async function inferBranch(name, groupName) {
  // Build a clean college name from the group name
  // e.g. "CBIT Students 2024" → "CBIT"
  const college = groupName.replace(/students?/i, '').replace(/\d{4}/g, '').trim()

  // --- THE PROMPT ---
  // We tell Claude exactly what to search for and exactly what format to return.
  // Being very explicit about JSON-only output is important — otherwise Claude
  // might add explanatory text that breaks our JSON.parse() later.
  const prompt = `
You are a research assistant. A student named "${name}" is part of a college community for "${college}" in India.

Search online to find what academic branch or department this student belongs to.
Try searches like:
- "${name} ${college} branch"
- "${name} ${college} LinkedIn"
- "${name} ${college} CSE ECE"
- "${name} ${college} department"

Rules:
- Only return a branch if you are reasonably confident it is the correct person
- Common Indian engineering branches: CSE, ECE, EEE, Mechanical, Civil, IT, Chemical, Biotechnology, MBA, MCA
- If the name is too generic (like "Rahul" with no surname) and you find multiple matches, return null
- If you find nothing, return null

Respond ONLY with a JSON object, no other text, no markdown backticks:
{
  "branch": "CSE" or null,
  "confidence": "HIGH" or "LOW" or null,
  "source": "the URL or description of where you found this" or null
}
`

  // --- CALL THE CLAUDE API ---
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1000,

      // --- ENABLE WEB SEARCH ---
      // This gives Claude the ability to actually browse the web.
      // Without this, it would only use its training data (outdated, unreliable for individuals).
      tools: [
        {
          type: 'web_search_20250305',
          name: 'web_search',
        }
      ],

      messages: [
        { role: 'user', content: prompt }
      ],
    })
  })

  if (!response.ok) {
    const err = await response.text()
    throw new Error(`Claude API error: ${response.status} — ${err}`)
  }

  const data = await response.json()

  // --- PARSE THE RESPONSE ---
  // Claude's response comes back as an array of content blocks.
  // We want the text blocks (not the tool_use blocks which are the search calls).
  // There might be multiple text blocks — we join them all.
  const textBlocks = data.content
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('\n')
    .trim()

  if (!textBlocks) {
    return { branch: null, confidence: null, source: null }
  }

  // Strip any accidental markdown code fences Claude might have added
  // e.g. ```json { ... } ``` → { ... }
  const cleaned = textBlocks
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim()

  // Parse the JSON
  try {
    const result = JSON.parse(cleaned)
    return {
      branch: result.branch || null,
      confidence: result.confidence || null,
      source: result.source || null,
    }
  } catch (parseErr) {
    // If Claude didn't return valid JSON for some reason, log it and return null
    console.error('  ⚠️  Could not parse AI response as JSON:', cleaned)
    return { branch: null, confidence: null, source: null }
  }
}

module.exports = { inferBranch }
