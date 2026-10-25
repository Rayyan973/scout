async function request(url, body) {
    const options = { signal: AbortSignal.timeout(60000) }
    if(body) {
        options.method = 'POST'
        options.headers = { 'Content-Type': 'application/json' }
        options.body = JSON.stringify(body)
    }

    const response = await fetch(url, options)
    if(!response.ok) throw new Error('Request failed with status ' + response.status)
    return response.json()
}

async function askOllama(prompt) {
    const host = process.env.OLLAMA || 'http://127.0.0.1:11434'
    const data = await request(host + '/v1/chat/completions', {
        model: process.env.OLLAMA_MODEL || 'llama3.1:8b',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1
    })

    const text = data.choices[0].message.content.trim()
    const result = JSON.parse(text.replace(/^```(?:json)?/i, '').replace(/```$/, ''))
    if(result?.branch === null) return { branch: null, confidence: null, source: null }
    if(typeof result?.branch !== 'string' || !['HIGH', 'LOW'].includes(result.confidence)) {
        throw new Error('Invalid answer')
    }
    return { branch: result.branch, confidence: result.confidence, source: result.source ?? null }
}

async function run(search) {
    const [name, college] = process.argv.slice(2)
    if(!name?.trim() || !college?.trim()) {
        console.error('Pass a name and college as two arguments.')
        process.exitCode = 1
        return
    }

    try {
        const result = await search(name, college)
        console.log(JSON.stringify(result))
    } catch {
        console.error('Search failed. Check the search service and Ollama response.')
        process.exitCode = 1
    }
}

module.exports = { request, askOllama, run }
