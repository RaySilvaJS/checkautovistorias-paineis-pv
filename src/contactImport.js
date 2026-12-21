const digitsOnly = (value) => String(value || '').replace(/\D/g, '')

function validDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function hasDateAndEmoji(value) {
  const name = String(value || '')
  const match = name.match(/\b(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})\b/)
  return Boolean(match && validDate(Number(match[3]), Number(match[2]), Number(match[1])) && /\p{Extended_Pictographic}/u.test(name))
}

function detailsFromName(value, plans) {
  const displayName = String(value || '').replace(/\s+/g, ' ').trim()
  const dateMatch = displayName.match(/\b(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})\b/)
  const due = dateMatch ? validDate(Number(dateMatch[3]), Number(dateMatch[2]), Number(dateMatch[1])) : ''
  const planHint = plans.find((plan) => plan.type && displayName.startsWith(plan.type))?.name
    || (displayName.startsWith('🔍') ? plans.find((plan) => /sawney/i.test(plan.name))?.name : '')
    || (displayName.startsWith('💎') ? plans.find((plan) => /painel/i.test(plan.name))?.name : '')
    || (displayName.startsWith('🏷️') ? plans.find((plan) => /placa/i.test(plan.name))?.name : '')
    || (displayName.startsWith('🚗') ? plans.find((plan) => /sawney.*placa|placa.*sawney/i.test(plan.name))?.name : '')
    || ''
  const name = dateMatch
    ? displayName.slice(dateMatch.index + dateMatch[0].length).replace(/^[\s|·,:;-]+/, '').trim()
    : displayName.replace(/^(?:🔍|💎|🏷️|🚗)\s*/, '').trim()
  return { name: name || displayName, due, planHint, sourceName: displayName }
}

export const parseContactName = (value, plans = []) => detailsFromName(value, plans)

function parseVCard(text, plans) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').reduce((result, line) => {
    if (/^[ \t]/.test(line) && result.length) result[result.length - 1] += line.slice(1)
    else result.push(line)
    return result
  }, [])
  const contacts = []
  let current = null
  for (const line of lines) {
    if (line.trim().toUpperCase() === 'BEGIN:VCARD') { current = { names: [], phones: [] }; continue }
    if (!current) continue
    if (line.trim().toUpperCase() === 'END:VCARD') {
      const name = current.names.find(Boolean) || ''
      for (const phone of current.phones) {
        if (digitsOnly(phone).length >= 10) contacts.push({ ...detailsFromName(name, plans), phone: phone.trim() })
      }
      current = null
      continue
    }
    const separator = line.indexOf(':')
    if (separator < 0) continue
    const property = line.slice(0, separator).split(';')[0].toUpperCase()
    const value = line.slice(separator + 1).replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim()
    if (['FN', 'ORG'].includes(property)) current.names.push(value)
    if (property === 'N' && value) current.names.push(value.split(';').filter(Boolean).reverse().join(' '))
    if (property === 'TEL' && value) current.phones.push(value.replace(/^tel:/i, '').replace(/;ext=.*$/i, ''))
  }
  return contacts
}

function parseCsvRows(text) {
  const firstLine = String(text).split(/\r?\n/, 1)[0] || ''
  const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ','
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  const input = String(text).replace(/^\uFEFF/, '')
  for (let index = 0; index < input.length; index++) {
    const character = input[index]
    if (character === '"') {
      if (quoted && input[index + 1] === '"') { cell += '"'; index++ }
      else quoted = !quoted
    } else if (character === delimiter && !quoted) {
      row.push(cell); cell = ''
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && input[index + 1] === '\n') index++
      row.push(cell)
      if (row.some((item) => item.trim())) rows.push(row)
      row = []; cell = ''
    } else cell += character
  }
  row.push(cell)
  if (row.some((item) => item.trim())) rows.push(row)
  return rows
}

function parseCsv(text, plans) {
  const rows = parseCsvRows(text)
  if (rows.length < 2) return []
  const headers = rows[0].map((value) => value.trim().toLowerCase())
  const nameIndex = headers.findIndex((value) => /^(name|nome|display name|formatted name)$/.test(value))
  const phoneIndices = headers.map((value, index) => /phone|telefone|mobile|celular|whatsapp/.test(value) ? index : -1).filter((index) => index >= 0)
  const hasHeaders = nameIndex >= 0 && phoneIndices.length > 0
  const dataRows = hasHeaders ? rows.slice(1) : rows
  const contacts = []
  for (const row of dataRows) {
    const phoneIndex = hasHeaders ? phoneIndices.find((index) => digitsOnly(row[index]).length >= 10) : row.findIndex((value) => digitsOnly(value).length >= 10)
    if (phoneIndex < 0) continue
    const name = hasHeaders ? row[nameIndex] : row.find((value, index) => index !== phoneIndex && value.trim()) || ''
    contacts.push({ ...detailsFromName(name, plans), phone: row[phoneIndex] })
  }
  return contacts
}

export function parseContactFile(text, filename, plans = []) {
  const extension = String(filename || '').split('.').pop().toLowerCase()
  if (extension !== 'vcf' && extension !== 'vcard' && extension !== 'csv') {
    throw new Error('Use uma agenda exportada em formato .vcf ou .csv.')
  }
  const contacts = extension === 'csv' ? parseCsv(text, plans) : parseVCard(text, plans)
  const seen = new Set()
  return contacts.filter((contact) => {
    if (!hasDateAndEmoji(contact.sourceName)) return false
    const digits = digitsOnly(contact.phone).replace(/^0+/, '')
    const phone = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits
    if (phone.length < 10 || seen.has(phone)) return false
    seen.add(phone)
    return true
  })
}
