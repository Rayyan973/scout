const { request, askOllama, run } = require('./ollama')
const TINYSEARCH = process.env.TINYSEARCH || 'http://127.0.0.1:8001'

async function inferBranch(name, college) {
    //TinySearch puts the excerpts and source URLs in answer
    const data = await request(TINYSEARCH + '/research', {
        query: `${name} ${college} student branch or department`
    })
    if(!data.answer?.trim()) return { branch: null, confidence: null, source: null }

    const prompt = `${data.answer}

Based only on these results, what academic branch or department does ${name} from ${college} study?
Common branches include CSE, ECE, EEE, MnC, Mechanical, Civil, IT, Chemical, Biotechnology, MME, MBA and MCA.
Reply in JSON only with "branch", "confidence" ("HIGH" or "LOW") and "source" (URL).
Use null if uncertain. Do not guess.`
    return askOllama(prompt)
}

if(require.main === module) run(inferBranch)

module.exports = { inferBranch }
