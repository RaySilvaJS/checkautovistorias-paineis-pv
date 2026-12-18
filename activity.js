import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

// Diário de tudo que acontece no sistema (tela "Registro de atividades"). Fica em data/activity.json e
// guarda os últimos eventos. Categorias: grupos, mensagens, pagamentos, clientes, conexao, sistema, erro.

const file = 'data/activity.json'
const limit = 4000
const printLog = console.log.bind(console)
const printError = console.error.bind(console)

let entries = []
try { if (existsSync(file)) entries = JSON.parse(readFileSync(file, 'utf8')) } catch { entries = [] }
// Limpa avisos falsos de uma versão anterior (grupos na lista de clientes apareciam como 'alterados')
entries = entries.filter((item) => item.detail !== 'valor undefined → undefined')
let dirty = false
let counter = entries.reduce((max, item) => Math.max(max, item.id || 0), 0)

const flush = () => {
  if (!dirty) return
  dirty = false
  try { mkdirSync('data', { recursive: true }); writeFileSync(file, JSON.stringify(entries)) } catch { /* sem disco: mantém em memória */ }
}
setInterval(flush, 5000).unref?.()
for (const signal of ['exit', 'SIGINT', 'SIGTERM']) process.on(signal, () => { flush(); if (signal !== 'exit') process.exit(0) })

const clip = (value, size) => { const text = String(value ?? '').replace(/\s+/g, ' ').trim(); return text.length > size ? `${text.slice(0, size)}…` : text }

export function logActivity(category, title, detail = '', extra = {}) {
  const entry = { id: ++counter, at: Date.now(), category, title: clip(title, 240), detail: clip(detail, 400), ...extra }
  entries.push(entry)
  if (entries.length > limit) entries = entries.slice(-limit)
  dirty = true
  return entry
}

export function getActivity({ category = '', query = '', limit: max = 300, before = 0 } = {}) {
  const needle = String(query || '').toLowerCase()
  const list = []
  for (let index = entries.length - 1; index >= 0 && list.length < max; index--) {
    const entry = entries[index]
    if (before && entry.id >= before) continue
    if (category && entry.category !== category) continue
    if (needle && !`${entry.title} ${entry.detail} ${entry.who || ''} ${entry.group || ''}`.toLowerCase().includes(needle)) continue
    list.push(entry)
  }
  return list
}

export const countActivity = () => entries.length

// Tudo que o sistema já escreve no terminal também vai para o registro (erros viram a categoria "erro")
export function captureConsole() {
  const category = (text) => /^(Pix|Saque|LofyPay|Renova)/i.test(text) ? 'pagamentos' : 'sistema'
  console.log = (...args) => { printLog(...args); try { const text = args.map(String).join(' '); if (/^Checkauto em /.test(text)) return; logActivity(category(text), text) } catch { /* nunca atrapalha */ } }
  console.error = (...args) => { printError(...args); try { logActivity('erro', args.map((item) => item?.message || String(item)).join(' ')) } catch { /* nunca atrapalha */ } }
  console.warn = console.log
}
