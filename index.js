const { createPrivateKey } = require('node:crypto')
const baileys = require('@whiskeysockets/baileys')
const qrCode = require('qrcode-terminal')
const { recordMember, updateMemberBranch, retryRead } = require('./sheets')
const { inferBranch } = require('./agent')

function checkConfig() {
    const required = ['SHEET_ID', 'GOOGLE_SERVICE_ACCOUNT_EMAIL', 'GOOGLE_PRIVATE_KEY']
    if(process.env.ENABLE_ENRICHMENT === 'true') required.push('ANTHROPIC_API_KEY')
    for(const key of required) {
        if(!process.env[key]?.trim()) throw new Error('Missing ' + key)
    }

    if(!/^[\w-]+$/.test(process.env.SHEET_ID)) throw new Error('Invalid SHEET_ID')
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL)) {
        throw new Error('Invalid GOOGLE_SERVICE_ACCOUNT_EMAIL')
    }
    try {
        const key = createPrivateKey(process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'))
        if(key.asymmetricKeyType !== 'rsa') throw new Error()
    } catch {
        throw new Error('Invalid GOOGLE_PRIVATE_KEY')
    }
}

function rememberContacts(names, contacts) {
    if(!Array.isArray(contacts)) return
    for(const contact of contacts) {
        const name = [contact?.notify, contact?.name].find(value => typeof value === 'string' && value.trim())?.trim()
        if(!name) continue
        for(const id of [contact.id, contact.jid, contact.lid]) {
            if(id) names.set(id, name)
        }
    }
}

function getParticipant(participant, group, names) {
    const id = typeof participant === 'string' ? participant : participant?.id
    if(typeof id !== 'string' || !id) return null

    const participants = Array.isArray(group.participants) ? group.participants : []
    const contact = participants.find(p => p?.id === id || p?.lid === id || p?.jid === id)

    //the number before @lid isn't a phone number
    const ids = [
        id, participant?.jid, participant?.phoneNumber,
        contact?.jid, contact?.id, contact?.phoneNumber
    ]
    for(const jid of ids) {
        if(typeof jid !== 'string') continue
        const match = jid.match(/^([1-9]\d{5,14})(?::\d+)?@s\.whatsapp\.net$/)
        if(!match) continue

        const phone = match[1]
        const name = names.get(id) || names.get(jid) || names.get(phone + '@s.whatsapp.net') ||
            names.get(contact?.lid) || participant?.notify || contact?.notify || participant?.name || contact?.name || ''
        return { phone, name: typeof name === 'string' ? name.trim() : '' }
    }
    return null
}

async function enrichMemberBranch(phone, name, groupName) {
    try {
        const result = await inferBranch(name, groupName)
        await updateMemberBranch(phone, result.branch || '', result.confidence || 'UNRESOLVED', result.source || '')
    } catch {
        console.error('Branch lookup or update failed. Check the provider and sheet.')
    }
}

async function handleJoin(sock, names, event) {
    if(event?.action !== 'add' || !Array.isArray(event.participants) || !event.participants.length) return
    if(typeof event.id !== 'string' || !event.id.endsWith('@g.us')) return

    const dateJoined = new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })
    let group
    try {
        group = await retryRead(() => sock.groupMetadata(event.id))
        if(typeof group?.subject !== 'string' || !group.subject.trim()) throw new Error()
    } catch {
        console.error('Could not load group metadata. Check the connection.')
        return
    }

    for(const participant of event.participants) {
        try {
            const member = getParticipant(participant, group, names)
            if(!member) {
                console.warn('Skipped a participant without a phone address.')
                continue
            }

            const { phone, name } = member
            const added = await recordMember({
                phone, name, group: group.subject, dateJoined,
                branch: '', confidence: '', verified: '❔'
            })
            if(!added) continue
            console.log('Member added.')

            if(name && process.env.ENABLE_ENRICHMENT === 'true') {
                void enrichMemberBranch(phone, name, group.subject)
            }
        } catch {
            console.error('Could not record member. Check sheet access, headers and existing rows before replay.')
        }
    }
}

async function startBot(whatsapp = baileys) {
    const { makeWASocket, useMultiFileAuthState, DisconnectReason, DEFAULT_CONNECTION_CONFIG } = whatsapp
    const { state, saveCreds } = await useMultiFileAuthState('auth_info')
    const names = new Map()
    let delay = 1000

    function reconnect() {
        console.log('Connection closed. Reconnecting...')
        setTimeout(() => {
            try {
                connect()
            } catch {
                reconnect()
            }
        }, delay)
        delay = Math.min(30000, delay * 2)
    }

    function connect() {
        const logger = DEFAULT_CONNECTION_CONFIG.logger.child({}, { level: 'silent' })
        const sock = makeWASocket({ auth: state, logger })
        const events = sock.ev
        let closed = false

        events.on('creds.update', async () => {
            try {
                await saveCreds()
            } catch {
                console.error('Could not save the session. Check auth_info permissions.')
            }
        })

        events.on('messaging-history.set', data => rememberContacts(names, data.contacts))
        events.on('contacts.upsert', contacts => rememberContacts(names, contacts))
        events.on('contacts.update', contacts => rememberContacts(names, contacts))
        events.on('group-participants.update', event => {
            if(!closed) return handleJoin(sock, names, event)
        })

        events.on('connection.update', ({ connection, lastDisconnect, qr }) => {
            if(closed) return
            if(qr) {
                if(process.stdout.isTTY) {
                    console.log('Scan this QR in WhatsApp under Linked Devices.')
                    qrCode.generate(qr, { small: true })
                } else {
                    console.error('Start the bot in an interactive terminal to scan the login QR.')
                }
            }
            if(connection === 'open') {
                console.log('Connected to WhatsApp!')
                delay = 1000
            }
            if(connection !== 'close') return
            closed = true

            const reason = lastDisconnect?.error?.output?.statusCode
            if(reason === DisconnectReason.loggedOut || reason === DisconnectReason.connectionReplaced) {
                console.error('Session logged out or replaced. Check linked devices before restarting.')
                process.exitCode = 1
                return
            }
            reconnect()
        })
    }

    connect()
}

if(require.main === module) {
    process.umask(0o077)
    try {
        checkConfig()
        startBot().catch(() => {
            console.error('Could not start WhatsApp. Check session access and connectivity.')
            process.exitCode = 1
        })
    } catch (err) {
        console.error(err.message)
        process.exitCode = 1
    }
}

module.exports = { startBot, handleJoin }
