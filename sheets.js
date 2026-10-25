const { GoogleSpreadsheet } = require('google-spreadsheet')
const { JWT } = require('google-auth-library')
const { setTimeout: sleep } = require('node:timers/promises')
require('dotenv').config()

const HEADERS = [
    'Phone', 'Name', 'College', 'Group', 'Branch',
    'Confidence', 'Source', 'Date Joined', 'Verified'
]

function inferCollege(groupName) {
    if(!groupName) return ''
    if(/\b(common|general|all|community|main)\b/i.test(groupName)) return 'Common'
    return groupName.replace(/\bstudents?\b|\b\d{4}\b/gi, '').replace(/\s+/g, ' ').trim()
}

async function retryRead(read) {
    for(let i=0; ; i++) {
        try {
            return await read()
        } catch (err) {
            const status = err.response?.status
            const temporary = status === 429 || status >= 500 ||
                ['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'ECONNABORTED'].includes(err.code)
            if(!temporary || i === 2) throw err
            await sleep(500 * 2 ** i)
        }
    }
}

async function getSheet() {
    const auth = new JWT({
        email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
        key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        scopes: ['https://www.googleapis.com/auth/spreadsheets']
    })
    const doc = new GoogleSpreadsheet(process.env.SHEET_ID, auth)
    doc.sheetsApi.defaults.timeout = 15000

    await doc.loadInfo()
    const sheet = doc.sheetsByIndex[0]
    if(!sheet) throw new Error('Missing first worksheet')
    await sheet.loadHeaderRow()
    if(HEADERS.some((header, i) => sheet.headerValues[i] !== header)) {
        throw new Error('Check columns A through I in the first worksheet')
    }
    return { doc, sheet }
}

async function findMember(phone) {
    const { doc, sheet } = await getSheet()
    const rows = await sheet.getRows()
    const row = rows.find(r => String(r.get('Phone')).trim().replace(/^\+/, '') === phone)
    return { doc, sheet, row }
}

async function memberExists(phone) {
    const { row } = await retryRead(() => findMember(phone))
    return Boolean(row)
}

async function appendMember({ phone, name, group, branch, confidence, verified, dateJoined }, worksheet) {
    const sheet = worksheet || (await retryRead(getSheet)).sheet

    //a name starting with = should stay text
    await sheet.addRow([
        phone, name, inferCollege(group), group, branch, confidence, '', dateJoined, verified
    ], { raw: true, insert: true })
}

async function insertIfMissing(member) {
    const { sheet, row } = await retryRead(() => findMember(member.phone))
    if(row) return false

    await appendMember(member, sheet)
    return true
}

const pending = new Map()

async function recordMember(member) {
    const { phone } = member

    //only the first event should start a search
    if(pending.has(phone)) {
        await pending.get(phone)
        return false
    }

    const write = insertIfMissing(member)
    pending.set(phone, write)
    try {
        return await write
    } finally {
        pending.delete(phone)
    }
}

async function updateMemberBranch(phone, branch, confidence, source) {
    const { doc, sheet, row } = await retryRead(() => findMember(phone))
    if(!row) throw new Error('Member row missing')
    if(row.get('Verified') !== '❔' || row.get('Branch')) return

    //only update E:G so we don't touch Verified
    const range = sheet.a1SheetName + '!E' + row.rowNumber + ':G' + row.rowNumber
    await doc.sheetsApi.put('/values/' + encodeURIComponent(range), {
        values: [[branch, confidence, source]]
    }, { params: { valueInputOption: 'RAW' } })
}

module.exports = { recordMember, appendMember, memberExists, updateMemberBranch, inferCollege, retryRead }
