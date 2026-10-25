const { test } = require('node:test')
const assert = require('node:assert/strict')
const { test: search } = require('../scoutr/testSearXNG')
const { inferBranch } = require('../scoutr/testTinySearch')

test('standalone searches pass only returned evidence to Ollama', async t => {
    const result = { branch: 'IT', confidence: 'LOW', source: 'https://example.org' }
    const urls = []
    t.mock.method(global, 'fetch', async (url, options) => {
        urls.push(new URL(url))
        if(urls.length === 1) return Response.json({ results: [{ content: 'excerpt' }] })
        if(urls.length === 3) return Response.json({ answer: 'excerpt' })
        const body = JSON.parse(options.body)
        assert.match(body.messages[0].content, /excerpt/)
        return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] })
    })

    assert.deepEqual(await search('A & B', 'Test'), result)
    assert.deepEqual(await inferBranch('A & B', 'Test'), result)
    assert.equal(urls[0].searchParams.get('q'), 'A & B Test branch department')
    assert.deepEqual(urls.map(url => url.pathname), ['/search', '/v1/chat/completions', '/research', '/v1/chat/completions'])
})

test('empty snippets skip the model and HTTP errors propagate', async t => {
    const fetch = t.mock.method(global, 'fetch', async () => Response.json({ results: [] }))
    assert.equal((await search('Example', 'Test')).branch, null)
    assert.equal(fetch.mock.callCount(), 1)
    fetch.mock.mockImplementation(async () => new Response('', { status: 503 }))
    await assert.rejects(inferBranch('Example', 'Test'), /503/)
})
