import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { getConnection, getGroupMembers, pushNameOf, setGroupAdmin } from './whatsapp.js'

const stateFile = 'data/state.json'
const graceDays = 3
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const tail = (value) => String(value || '').replace(/\D/g, '').slice(-8)
const base = (id) => String(id).split('@')[0].split(':')[0]
// Números que nunca são mexidos (nem marcados, nem tiram admin): equipe e outros bots (ex.: o bot de consulta
// de cada grupo). O .env continua valendo; a lista da tela se soma a ele e não precisa reiniciar o servidor.
const envKeep = (process.env.ADMIN_KEEP || '').split(',').map(tail).filter(Boolean)

let state = { clients: [], groups: [], autoAdmin: false, protectedNumbers: [], ...(existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {}) }
const save = () => { mkdirSync('data', { recursive: true }); writeFileSync(stateFile, JSON.stringify(state)) }
const status = { running: false, dryRun: false, lastRun: null, error: null, log: [], report: [] }

export const daysLeft = (due) => Math.round((new Date(`${due}T12:00:00`) - new Date().setHours(12, 0, 0, 0)) / 86400000)

// Fallback antes de a tela enviar os planos de verdade (já com o R$1 a mais: 15/30/100 -> 16/31/101)
const defaultPlans = [{ name: 'Sawney', value: 16 }, { name: 'Sawney + Placa', value: 31 }, { name: 'Painel', value: 101 }]

// Fonte de verdade dos dados do painel (clientes, grupos, planos, mensagens): fica no servidor, em arquivo —
// não depende mais só do navegador. Qualquer navegador que abrir o painel lê e escreve aqui.
export const setSnapshot = ({ clients, groups, plans, templates, panels }) => {
  if (!Array.isArray(clients) || !Array.isArray(groups)) throw new Error('Dados inválidos.')
  state = {
    ...state, clients, groups,
    ...(Array.isArray(plans) && plans.length && { plans }),
    ...(Array.isArray(templates) && templates.length && { templates }),
    ...(Array.isArray(panels) && panels.length && { panels }),
  }
  save()
}

export const getFullState = () => ({ clients: state.clients, groups: state.groups, plans: state.plans || null, templates: state.templates || null, panels: state.panels || null })

export const getPlans = () => (state.plans?.length ? state.plans : defaultPlans).map(({ name, value }) => ({ name, value: Number(value) })).filter((plan) => plan.value > 0)

export const findClientByPhone = (phone) => phone && tail(phone).length === 8 ? state.clients.find((client) => !String(client.phone).endsWith('@g.us') && tail(client.phone) === tail(phone)) : null

export const isKept = (phone) => { const key = tail(phone); return envKeep.includes(key) || (state.protectedNumbers || []).includes(key) }
export const getSnapshot = () => state
export const getProtectedNumbers = () => state.protectedNumbers || []
export const setProtectedNumbers = (list) => {
  state = { ...state, protectedNumbers: (Array.isArray(list) ? list : []).map(tail).filter((value) => value.length >= 4) }
  save()
  return state.protectedNumbers
}

// Grupos controlados pelo Monitoramento de contratos não entram nos "Admins automáticos" (as regras brigariam)
let skipGroup = () => false
export const setSkipGroup = (fn) => { skipGroup = fn }

const addDays = (date, days) => { const next = new Date(`${date}T12:00:00`); next.setDate(next.getDate() + days); return next.toISOString().slice(0, 10) }

// Pix confirmado: o servidor anota a renovação (30 dias a partir do maior entre hoje e o vencimento atual).
// Os clientes vivem no navegador, então isto vale como "sobreposição" até a tela aplicar e enviar a cópia nova.
export function recordRenewal({ phone, name, plan, months }) {
  const key = tail(phone)
  if (key.length !== 8) return null
  const n = Math.min(24, Math.max(1, Number(months) || 1))
  const today = new Date().toLocaleDateString('sv-SE')
  const matches = state.clients.filter((client) => client.due && !String(client.phone).endsWith('@g.us') && tail(client.phone) === key)
  const current = matches.reduce((best, item) => (!best || item.due > best.due ? item : best), null)
  const lifetime = current && daysLeft(current.due) > 400
  const due = lifetime ? current.due : addDays(current && current.due > today ? current.due : today, 30 * n)
  const renewal = { due, months: n, plan: plan || current?.plan || '', name: name || current?.name || 'Cliente', phone: String(phone).replace(/\D/g, ''), at: Date.now() }
  state = { ...state, renewals: { ...(state.renewals || {}), [key]: renewal } }
  save()
  return renewal
}

// Lista de clientes com as renovações recentes aplicadas por cima (pagou e ainda não sincronizou = já vale)
export function liveClients() {
  const list = state.clients.map((client) => ({ ...client }))
  for (const [key, renewal] of Object.entries(state.renewals || {})) {
    if (Date.now() - renewal.at > 45 * 86400000) continue
    const found = list.filter((client) => !String(client.phone).endsWith('@g.us') && tail(client.phone) === key)
    if (!found.length) { list.push({ id: `pix-${key}`, name: renewal.name, phone: renewal.phone, due: renewal.due, plan: renewal.plan }); continue }
    for (const client of found) {
      if (client.plan === 'Parceiro') continue
      // Só sobrepõe enquanto a renovação for mais nova que o cadastro; depois que a tela sincronizou (mesmo vencimento
      // ou maior), o plano do cadastro manda — senão trocar o plano na tela era desfeito pelo plano do Pix.
      if (renewal.due <= client.due) continue
      list[list.indexOf(client)] = { ...client, due: renewal.due, plan: renewal.plan || client.plan }
    }
  }
  return list
}

export const setEnabled = (enabled) => { state = { ...state, autoAdmin: Boolean(enabled) }; save() }

export const getAdminStatus = () => ({ enabled: state.autoAdmin, ...status, log: status.log.slice(-100), clients: state.clients.length, groups: state.groups.length })

// Mais de 3 dias para vencer = admin; 3 dias ou menos (inclui vencido) = sem admin.
export function planChanges(members, clients, me = []) {
  const changes = []
  const expired = []
  let unresolved = 0
  const registered = clients.filter((client) => client.due && !String(client.phone).endsWith('@g.us'))
  for (const member of members) {
    if (member.admin === 'superadmin' || me.includes(base(member.id))) continue
    if (!member.phone) { unresolved++; continue }
    if (isKept(member.phone)) continue
    const client = registered.find((item) => tail(item.phone) === tail(member.phone))
    if (!client) continue
    if (client.plan === 'Parceiro') continue
    const days = daysLeft(client.due)
    if (days < 0) expired.push(client.name)
    const shouldBeAdmin = days > graceDays
    if (shouldBeAdmin && !member.admin) changes.push({ member, client, days, action: 'promote' })
    if (!shouldBeAdmin && member.admin) changes.push({ member, client, days, action: 'demote' })
  }
  return { changes, expired, unresolved }
}

// Lista atualizada de quem está em cada grupo, cruzada com os clientes cadastrados
const statusOrder = ['expired', 'notClient', 'unresolved', 'soon', 'ok', 'partner', 'staff', 'owner']

export function classify(member, clients) {
  const base = { phone: member.phone, admin: Boolean(member.admin), name: null, due: null, days: null, plan: null }
  if (member.admin === 'superadmin') return { ...base, status: 'owner' }
  if (!member.phone) return { ...base, status: 'unresolved' }
  if (isKept(member.phone)) return { ...base, status: 'staff' }
  const client = clients.find((item) => tail(item.phone) === tail(member.phone))
  if (!client) return { ...base, status: 'notClient' }
  const days = daysLeft(client.due)
  const status = client.plan === 'Parceiro' ? 'partner' : days < 0 ? 'expired' : days <= graceDays ? 'soon' : 'ok'
  return { ...base, status, name: client.name, due: client.due, days, plan: client.plan || null }
}

export async function auditGroups() {
  if (getConnection().status !== 'connected') throw new Error('WhatsApp não está conectado.')
  const clients = liveClients().filter((client) => client.due && !String(client.phone).endsWith('@g.us'))
  const groups = []
  for (const group of state.groups) {
    if (!String(group.identifier).endsWith('@g.us')) continue
    try {
      const info = await getGroupMembers(group.identifier)
      const members = info.members
        .filter((member) => !info.me.includes(base(member.id)))
        .map((member) => { const row = classify(member, clients); return row.name ? row : { ...row, pushName: pushNameOf(member.phone, member.id) } })
        .sort((a, b) => statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status) || String(a.phone).localeCompare(String(b.phone)))
      const counts = Object.fromEntries(statusOrder.map((status) => [status, members.filter((member) => member.status === status).length]))
      groups.push({ group: group.name, subject: info.subject, total: members.length, counts, members })
    } catch (error) {
      groups.push({ group: group.name, error: `Não consegui ler o grupo: ${error.message}` })
    }
  }
  return { at: Date.now(), groups }
}

const record = (entry) => { status.log.push({ at: Date.now(), ...entry }); status.log = status.log.slice(-200) }

export function runSync({ dryRun = false } = {}) {
  if (status.running) throw new Error('Já existe uma sincronização em andamento.')
  if (getConnection().status !== 'connected') throw new Error('WhatsApp não está conectado.')
  Object.assign(status, { running: true, dryRun, error: null, report: [] })
  ;(async () => {
    try {
      for (const group of state.groups) {
        if (group.state !== 'Monitorando' || !String(group.identifier).endsWith('@g.us')) continue
        if (skipGroup(group.identifier)) { status.report.push({ group: group.name, warning: 'Este grupo está no Monitoramento de contratos, que já cuida dos admins.' }); continue }
        let info
        try { info = await getGroupMembers(group.identifier) } catch (error) { status.report.push({ group: group.name, warning: `Não consegui ler o grupo: ${error.message}` }); continue }
        if (!info.members.some((member) => info.me.includes(base(member.id)) && member.admin)) {
          status.report.push({ group: group.name, warning: 'O número conectado não é admin deste grupo, então não consigo promover nem remover admins.' })
          continue
        }
        const { changes, expired, unresolved } = planChanges(info.members, liveClients(), info.me)
        const line = { group: group.name, members: info.members.length, promoted: 0, demoted: 0, failed: 0, expired, unresolved }
        for (const { member, client, days, action } of changes) {
          try {
            if (!dryRun) { await setGroupAdmin(group.identifier, member.id, action === 'promote'); await wait(2000 + Math.random() * 2500) }
            line[action === 'promote' ? 'promoted' : 'demoted']++
            record({ group: group.name, name: client.name, action, days, dryRun })
          } catch (error) {
            line.failed++
            record({ group: group.name, name: client.name, action, days, dryRun, error: error.message })
          }
        }
        status.report.push(line)
      }
    } catch (error) { status.error = error.message }
    Object.assign(status, { running: false, lastRun: Date.now() })
  })()
  return getAdminStatus()
}

export function startScheduler() {
  setInterval(() => {
    if (!state.autoAdmin || status.running || getConnection().status !== 'connected') return
    try { runSync() } catch (error) { console.error('Admins automáticos:', error.message) }
  }, 30 * 60_000)
}
