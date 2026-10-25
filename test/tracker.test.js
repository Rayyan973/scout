const { test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { setImmediate: tick } = require('node:timers/promises')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const path = require('node:path')
const baileys = { ...require('@whiskeysockets/baileys') }
const qrCode = require('qrcode-terminal')
const { GoogleSpreadsheet } = require('google-spreadsheet')
const { JWT } = require('google-auth-library')

const phone = '15550100001'
const jid = phone + '@s.whatsapp.net'
const lid = '7777777777@lid'
const event = { action: 'add', id: '123@g.us', participants: [jid] }
const group = { subject: 'CBIT Students 2024', participants: [{ id: lid, jid }] }
const url = 'https://example.org/students'
const answer = { branch: 'CSE', confidence: 'HIGH', source: url }
const headers = ['Phone', 'Name', 'College', 'Group', 'Branch', 'Confidence', 'Source', 'Date Joined', 'Verified']

let rows, fields, reads, writes, searches, sockets, logs, saved
let readError, writeError, response

function searchResult(result) {
    return {
        stop_reason: 'end_turn',
        content: [
            { type: 'text', text: 'Searching' },
            { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url }] },
            { type: 'text', text: '```json\n' + JSON.stringify(result) + '\n```' }
        ]
    }
}

//mock the HTTP requests so the Sheets client still parses the rows
async function sheetRequest(config) {
    const range = decodeURIComponent(config.url)
    if(range === '/') {
        return { data: { properties: {}, sheets: [{ properties: {
            sheetId: 1, index: 0, title: 'Test', gridProperties: { rowCount: 100, columnCount: 9 }
        } }] } }
    }
    if(range === "/values/'Test'!A1:I1") return { data: { values: [fields] } }
    if(range === "/values/'Test'!A2:I100") {
        reads++
        if(readError) throw readError
        return { data: { values: structuredClone(rows) } }
    }

    const { values } = JSON.parse(config.data)
    writes.push([range, config.params.valueInputOption])
    if(writeError === 'before') throw new Error('private failure')
    if(range === "/values/'Test'!A1:append") {
        rows.push(values[0])
        if(writeError === 'after') throw new Error('lost reply')
        const updatedRange = "'Test'!A" + (rows.length+1) + ':I' + (rows.length+1)
        return { data: { updates: { updatedRange, updatedData: { values } } } }
    }

    const match = range.match(/^\/values\/'Test'!E(\d+):G\1$/)
    if(!match) throw new Error('Unexpected sheet request')
    rows[Number(match[1])-2].splice(4, 3, ...values[0])
    return { data: {} }
}

const loadInfo = GoogleSpreadsheet.prototype.loadInfo
const oldExitCode = process.exitCode
const bot = require('../index')

beforeEach(t => {
    rows = []
    fields = headers.slice()
    reads = 0
    writes = []
    searches = []
    sockets = []
    logs = []
    saved = 0
    readError = writeError = null
    response = searchResult(answer)
    Object.assign(process.env, {
        GOOGLE_PRIVATE_KEY: 'fake', GOOGLE_SERVICE_ACCOUNT_EMAIL: 'bot@example.org',
        SHEET_ID: 'fixture', ENABLE_ENRICHMENT: 'false', ANTHROPIC_API_KEY: 'dummy'
    })

    for(const method of ['log', 'error', 'warn']) {
        t.mock.method(console, method, (...args) => logs.push(args.join(' ')))
    }
    t.mock.method(JWT.prototype, 'getRequestHeaders', async () => ({}))
    t.mock.method(GoogleSpreadsheet.prototype, 'loadInfo', function () {
        this.sheetsApi.defaults.adapter = sheetRequest
        return loadInfo.call(this)
    })
    t.mock.method(global, 'fetch', async (endpoint, options) => {
        searches.push(JSON.parse(options.body))
        return Response.json(response)
    })
    t.mock.method(baileys, 'useMultiFileAuthState', async () => ({
        state: {}, saveCreds: async () => { saved++ }
    }))
    t.mock.method(baileys, 'makeWASocket', options => {
        const socket = { options, ev: new EventEmitter(), groupMetadata: async () => group }
        sockets.push(socket)
        return socket
    })
})

afterEach(() => {
    process.exitCode = oldExitCode
    assert.doesNotMatch(logs.join(' '), /155501|777777|CBIT|Example Student|private failure|dummy|@g.us/)
})

async function join(participants = [jid], names = new Map()) {
    await bot.handleJoin({ groupMetadata: async () => group }, names, { ...event, participants })
}

test('entry point rejects missing and invalid configuration before linking', t => {
    const cwd = fs.mkdtempSync(path.join(tmpdir(), 'tracker-'))
    t.after(() => fs.rmSync(cwd, { recursive: true }))
    const file = path.join(cwd, 'stderr')
    const env = { NODE_PATH: process.env.NODE_PATH }
    for(const error of ['Missing SHEET_ID', 'Invalid GOOGLE_PRIVATE_KEY']) {
        const fd = fs.openSync(file, 'w')
        const result = spawnSync(process.execPath, [path.resolve(__dirname, '../index.js')], {
            env, cwd, stdio: ['ignore', 'ignore', fd], timeout: 5000
        })
        fs.closeSync(fd)
        assert.ifError(result.error)
        assert.equal(result.status, 1)
        assert.equal(fs.readFileSync(file, 'utf8').trim(), error)
        Object.assign(env, {
            SHEET_ID: 'abc',
            GOOGLE_SERVICE_ACCOUNT_EMAIL: 'abc@example.org',
            GOOGLE_PRIVATE_KEY: 'bad'
        })
    }
})

test('linked session records a batch once, then enriches only the named member', async () => {
    process.env.ENABLE_ENRICHMENT = 'true'
    await bot.startBot(baileys)
    const { ev, options } = sockets[0]
    assert.equal(options.logger.level, 'silent')
    ev.emit('creds.update')
    ev.emit('connection.update', { connection: 'open' })
    ev.emit('messaging-history.set', { contacts: [{ id: lid, notify: 'Example Student' }] })
    const [onJoin] = ev.listeners('group-participants.update')
    const date = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })
    let release
    const wait = new Promise(resolve => { release = resolve })
    const fetch = global.fetch
    global.fetch = async (...args) => {
        await wait
        return fetch(...args)
    }
    await onJoin({ ...event, participants: [lid, '15550100002@s.whatsapp.net'] })
    assert.equal(saved, 1)
    assert.deepEqual(rows[0], [phone, 'Example Student', 'CBIT', group.subject, '', '', '', date, '❔'])
    assert.equal(rows[1][1], '')
    release()
    await tick()
    await onJoin({ ...event, id: '456@g.us' })
    assert.equal(rows.length, 2)
    assert.deepEqual(rows[0].slice(4, 7), ['CSE', 'HIGH', url])
    assert.equal(rows[0][8], '❔')
    assert.equal(searches.length, 1)
    const prompt = searches[0].messages[0].content
    assert.match(prompt, /Example Student/)
    assert.match(prompt, /CBIT/)
    assert.doesNotMatch(prompt, /155501|Students 2024|@g.us/)
    assert.deepEqual(writes, [
        ["/values/'Test'!A1:append", 'RAW'], ["/values/'Test'!A1:append", 'RAW'], ["/values/'Test'!E2:G2", 'RAW']
    ])
})

test('concurrent adds, device IDs and replays share a single phone row', async () => {
    await Promise.all(Array.from({ length: 20 }, () => join()))
    assert.equal(reads, 1)
    await join([phone + ':7@s.whatsapp.net', { id: lid, phoneNumber: jid }])
    assert.equal(rows.length, 1)
    assert.equal(writes.length, 1)
})

test('failed lookup blocks writes and later events can recover', async () => {
    readError = new Error('private failure')
    await join()
    assert.equal(writes.length, 0)
    readError = null
    await join()
    assert.equal(rows.length, 1)
})

test('transient read errors stop after three attempts', async () => {
    readError = Object.assign(new Error(), { response: { status: 503 } })
    await join()
    assert.equal(reads, 3)
    assert.equal(writes.length, 0)
})

test('an ambiguous append is checked on replay and never enriched prematurely', async () => {
    process.env.ENABLE_ENRICHMENT = 'true'
    const names = new Map([[jid, 'Example Student']])
    writeError = 'before'
    await join([jid], names)
    assert.equal(rows.length, 0)
    writeError = 'after'
    await join([jid], names)
    writeError = null
    await join([jid], names)
    assert.equal(rows.length, 1)
    assert.equal(writes.length, 2)
    assert.equal(searches.length, 0)
})

test('ignore non-adds, bad metadata, invalid addresses and unmapped LIDs', async () => {
    let calls = 0
    const socket = {
        groupMetadata: async () => {
            calls++
            throw new Error()
        }
    }
    for(const action of ['remove', 'promote', 'demote']) {
        await bot.handleJoin(socket, new Map(), { ...event, action })
    }
    await bot.handleJoin(socket, new Map(), { ...event, participants: null })
    await bot.handleJoin(socket, new Map(), event)
    assert.equal(calls, 1)
    await join([null, {}, 'invalid', '12345@lid', '12345678@g.us'])
    assert.equal(reads, 0)
    assert.equal(writes.length, 0)
})

test('wrong headers stop writes and existing numeric phone cells count', async () => {
    fields[0] = 'Wrong'
    await join()
    assert.equal(writes.length, 0)
    fields = headers
    rows.push([Number(phone)])
    await join()
    assert.equal(rows.length, 1)
})

test('manual review survives a late result and raw input stays literal', async () => {
    const { updateMemberBranch, memberExists, inferCollege } = require('../sheets')
    await join([jid], new Map([[jid, '=1+1']]))
    assert.equal(rows[0][1], '=1+1')
    assert.equal(writes[0][1], 'RAW')
    assert.equal(searches.length, 0)
    assert.equal(await memberExists(phone), true)
    rows[0][8] = '✅'
    await updateMemberBranch(phone, 'IT', 'LOW', url)
    assert.equal(writes.length, 1)
    assert.equal(inferCollege('Hall Students 2026'), 'Hall')
    assert.equal(inferCollege('All students'), 'Common')
})

test('unsubstantiated or malformed answers stay unresolved', async () => {
    process.env.ENABLE_ENRICHMENT = 'true'
    response = searchResult({ ...answer, source: 'https://example.org/other' })
    await join([jid], new Map([[jid, 'Example Student']]))
    await tick()
    assert.deepEqual(rows[0].slice(4, 7), ['', 'UNRESOLVED', ''])
    const { inferBranch } = require('../agent')
    for(const value of [
        null, searchResult({ ...answer, confidence: 'YES' }), searchResult(null),
        { stop_reason: 'end_turn', content: [{ type: 'text', text: 'private failure' }] }
    ]) {
        response = value
        assert.equal((await inferBranch('Example Student', 'CBIT')).branch, null)
    }
})

test('Claude errors leave the initial row intact', async t => {
    process.env.ENABLE_ENRICHMENT = 'true'
    t.mock.method(global, 'fetch', async () => new Response('private failure', { status: 403 }))
    await join([jid], new Map([[jid, 'Example Student']]))
    await tick()
    assert.equal(rows.length, 1)
    assert.equal(writes.length, 1)
    assert.ok(logs.some(line => line.includes('Branch lookup')))
})

test('one reconnect after a network close, none after logout', async t => {
    const qr = t.mock.method(qrCode, 'generate', () => {})
    const timers = []
    t.mock.method(global, 'setTimeout', (callback, delay) => timers.push({ callback, delay }))
    await bot.startBot(baileys)
    const { ev } = sockets[0]
    const terminal = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY')
    try {
        Object.defineProperty(process.stdout, 'isTTY', { value: false, configurable: true })
        ev.emit('connection.update', { qr: 'private failure' })
        assert.equal(qr.mock.callCount(), 0)
        Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true })
        ev.emit('connection.update', { qr: 'private failure' })
        assert.equal(qr.mock.callCount(), 1)
    } finally {
        if(terminal) Object.defineProperty(process.stdout, 'isTTY', terminal)
        else delete process.stdout.isTTY
    }
    ev.emit('connection.update', { connection: 'close' })
    ev.emit('connection.update', { connection: 'close' })
    assert.equal(timers.length, 1)
    assert.equal(timers[0].delay, 1000)
    timers[0].callback()
    assert.equal(sockets.length, 2)
    sockets[1].ev.emit('connection.update', {
        connection: 'close', lastDisconnect: { error: { output: { statusCode: baileys.DisconnectReason.loggedOut } } }
    })
    assert.equal(timers.length, 1)
    assert.equal(process.exitCode, 1)
})

test('disabled, unnamed, common group and phone-like searches send nothing', async () => {
    const { inferBranch } = require('../agent')
    await inferBranch('Example Student', 'CBIT')
    process.env.ENABLE_ENRICHMENT = 'true'
    await inferBranch('', 'CBIT')
    await inferBranch('Example Student', 'General')
    await inferBranch('+1 555 010 0001', 'CBIT')
    assert.equal(searches.length, 0)
})

test('a failed update leaves the row unverified and other joins still work', async () => {
    const { updateMemberBranch } = require('../sheets')
    await join()
    writeError = 'before'
    await assert.rejects(updateMemberBranch(phone, 'IT', 'LOW', url))
    assert.deepEqual(rows[0].slice(4, 7), ['', '', ''])
    assert.equal(rows[0][8], '❔')
    writeError = null
    await join(['15550100002@s.whatsapp.net'])
    assert.equal(rows.length, 2)
})
