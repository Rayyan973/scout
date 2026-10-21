const { request, askOllama, run } = require('./ollama')
const SEARXNG = process.env.SEARXNG || 'http://127.0.0.1:8888'

async function test(name, college) {
    //fetch search snippets from searxng
    const query = encodeURIComponent(`${name} ${college} branch department`)
    const data = await request(`${SEARXNG}/search?q=${query}&format=json`)
    const snippets = data.results.slice(0, 5).map(r => r.content).filter(Boolean).join('\n')
    if (!snippets) return { branch: null, confidence: null, source: null }

    const prompt = `Based only on these search results, what branch or department is ${name} from ${college} studying?
${snippets}
Reply in JSON only with "branch" and "confidence" ("HIGH" or "LOW"). Use null if unknown.`
    return askOllama(prompt)
}

if (require.main === module) run(test)

module.exports = { test }
