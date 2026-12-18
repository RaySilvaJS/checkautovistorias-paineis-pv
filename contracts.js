import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { daysLeft, getPlans, getSnapshot, isKept, liveClients, setSkipGroup } from './adminSync.js'
import * as whatsapp from './whatsapp.js'
import { logActivity } from './activity.js'

// Monitoramento de contratos por grupo: marca quem está sem contrato ativo, fecha o grupo e
// deixa como admin só quem tem contrato ativo. Só age nos grupos que você ligar.

const file = 'data/contracts.json'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const tail = (value) => String(value || '').replace(/\D/g, '').slice(-8)
const base = (id) => String(id).split('@')[0].split(':')[0]
// Marcação oculta: uma mensagem só, marcando todo mundo de uma vez (só divide se for muita gente)
const chunkSize = 250

// Qual grupo é qual, pelo nome (mesma ideia usada nas mensagens de "não é cliente" e no convite pós-pagamento)
const groupKindOf = (groupName) => (/placa/i.test(groupName) ? 'placa' : /painel/i.test(groupName) ? 'painel' : /sawney/i.test(groupName) ? 'sawney' : null)
// Sawney cobre só o grupo Sawney. Placa cobre só o grupo de placas. Sawney + Placa cobre os dois. Painel
// cobre tudo. Plano não reconhecido: não arrisca, trata como cobrindo tudo. Comparação exata (não é "contém
// placa"), senão o plano "Placa" avulso caía na mesma regra do "Sawney + Placa" e convidava pro grupo errado.
const planCoverage = (planName) => { const value = String(planName || '').trim().toLowerCase(); if (value === 'painel') return null; if (value === 'sawney + placa') return ['sawney', 'placa']; if (value === 'placa') return ['placa']; if (value === 'sawney') return ['sawney']; return null }
const planCoversGroup = (planName, groupKind) => { if (!groupKind) return true; const coverage = planCoverage(planName); return !coverage || coverage.includes(groupKind) }

const defaults = {
  groups: {},
  remindHours: 24,
  // Delay entre CADA mensagem privada enviada (aviso de vencimento, liberação...), sorteado dentro da faixa.
  // Intervalos curtos em massa são o que mais derruba um número — por isso o mínimo bem maior que o das ações no grupo.
  messageDelay: { min: 25, max: 60 },
  // Oferta a quem NÃO é cliente (opção por grupo): teto de ofertas por 24h e intervalo mínimo para reofertar o mesmo número
  offerDailyLimit: 30,
  // Quem está pago (plano em dia) mas não está no grupo do plano recebe o link. Começa desligado: ligue depois de
  // clicar em "Simular". Teto de convites por 24h para não parecer spam e não arriscar o número.
  missingInvite: false,
  missingDailyLimit: 20,
  missingNotified: {},
  missingLog: [],
  // O que conta como "usou os comandos do bot" no grupo (só a partir do começo da mensagem): prefixos seguidos de
  // letra/número (ex.: /placa ABC1234) e palavras-chave (ex.: "cpf 123..."). Separados por vírgula ou espaço.
  commands: { prefixes: '/ ! . #', keywords: 'cpf, placa, nome, telefone, cnpj, cep, renavam, chassi' },
  messages: {
    mention: '⚠️ *Atenção!* Quem recebeu esta notificação está *sem contrato ativo* (contrato vencido ou sem plano).\n\nO grupo foi *fechado para mensagens* e só volta a funcionar para quem estiver com o contrato em dia.\n\n👉 Para renovar, chame no privado: {contato}\nEscreva *renovar* e escolha o plano. O pagamento é reconhecido automaticamente e você é liberado no grupo. 🙏',
    private: 'Olá, {nome}! Seu contrato *venceu em {vencimento}*, por isso você perdeu a administração do grupo *{grupo}*.\n\nPara renovar é só responder *renovar* que eu gero o Pix. 🙏',
    released: '✅ Pagamento confirmado, {nome}! Seu contrato foi renovado até *{vencimento}* e você já foi liberado no grupo *{grupo}*. Obrigado! 🙏',
    invite: 'Pagamento confirmado, {nome}! 🎉\n\nPara acessar o grupo *{grupo}*, entre por este link:\n{link}\n\nAssim que você entrar, eu libero seu acesso automaticamente (e já viro admin, se for o caso). 🙏',
    missing: 'Oi, {nome}! 👋 Seu plano *{plano}* está ativo até *{vencimento}*, mas vi que você ainda *não está no grupo {grupo}*.\n\nEntre por este link:\n{link}\n\nAssim que você entrar, eu libero seu acesso automaticamente. 🙏',
    welcome: '🎉 Novo membro com contrato ativo! Seja bem-vindo(a) {mencao}.',
    offer: '{saudacao}\n\nVi que você está no grupo *{grupo}*, que é exclusivo para clientes com plano ativo. Com um plano você tem acesso às nossas consultas direto pelo WhatsApp, de forma rápida e sem burocracia. 🚗🔍\n\n*Planos (30 dias):*\n{planos}\n\n✅ Pagamento por Pix, com liberação automática no grupo em poucos instantes.\n✅ Renova só quando você quiser.\n\nQuer contratar? É só responder aqui com *ativar* que eu te mostro os planos e gero o Pix na hora. 🙏\n\nSe não tiver interesse, pode ignorar esta mensagem.',
    wrongPlan: 'Oi, {nome}! 👋 Vi que você está no grupo *{grupo}*, mas o seu plano atual (*{plano}*) não inclui esse acesso — por enquanto tirei sua administração aqui.\n\nSe quiser continuar com acesso a este grupo, é só fazer upgrade: responda *renovar* no privado que eu te mostro as opções. 🙏',
  },
  mentioned: {},
  // Quem pagou e ainda não estava no grupo: aguardando entrar pelo link (ou aprovação, se o grupo exigir)
  joins: {},
  // Quem tem contrato ativo mas o plano não cobre este grupo específico (ex.: só Sawney no grupo de Placa):
  // já foi avisado, para não repetir a mensagem toda hora (mesmo intervalo de remindHours)
  wrongPlanNotified: {},
  // Quem já foi avisado no privado de que o contrato venceu (por grupo: número -> vencimento avisado)
  expiredNotified: {},
  // Quem apareceu como 'não cliente' num grupo e desde quando (por grupo: número -> hora), para o prazo antes de rebaixar
  noneSeen: {},
  // Testes grátis: números liberados por um tempo (final do número -> dados) e os que já acabaram
  trials: {},
  trialHistory: [],
  // Quem já recebeu a oferta (final do número -> quando) e os envios das últimas 24h, para o teto diário
  offered: {},
  offerSent: [],
  // Quem já usou algum comando no grupo: { grupo: { idOuNúmero: { count, last } } }
  usage: {},
}

let data = (() => {
  try { const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}; return { ...defaults, ...saved, messages: { ...defaults.messages, ...(saved.messages || {}) } } } catch { return { ...defaults } }
})()
// Mensagem antiga (com lista visível "abaixo") não faz sentido na marcação oculta: troca pela nova
if (data.messages.mention.includes('{lista}')) data.messages.mention = defaults.messages.mention
const save = () => { mkdirSync('data', { recursive: true }); writeFileSync(file, JSON.stringify(data, null, 2)) }
setSkipGroup((identifier) => Boolean(data.groups[identifier]?.enabled))

// Tempo que alguém precisa ficar 'fora da lista de clientes' antes de perder o admin
const noneGraceMs = 8 * 60_000
// Testes grátis
const activeTrial = (phone) => { const trial = data.trials?.[tail(phone)]; return trial && trial.expiresAt > Date.now() ? trial : null }
const recentTrial = (phone) => (data.trialHistory || []).some((item) => item.key === tail(phone) && Date.now() - item.endedAt < 6 * 3600_000)
const offerCooldownMs = 30 * 86400_000
const greetings = ['Olá! 👋', 'Oi! 👋', 'Olá, tudo bem? 👋', 'Oi, tudo bem? 😊']
const money = (value) => `R$ ${Number(value).toFixed(2).replace('.', ',')}`
const planLines = () => getPlans().map((plan) => `• *${plan.name}* — ${money(plan.value)}`).join('\n')

// Registra quem usou um comando do bot em um grupo (chamado a cada mensagem de grupo). Só guarda em grupos ligados.
let usageDirty = false
const idKey = (value) => String(value || '').split('@')[0].split(':')[0]
const isCommand = (text) => {
  const value = String(text || '').trim().toLowerCase()
  if (!value) return false
  const words = (list) => String(list || '').split(/[\s,;]+/).filter(Boolean)
  const { prefixes, keywords } = { ...defaults.commands, ...(data.commands || {}) }
  if (words(prefixes).some((prefix) => value.startsWith(prefix.toLowerCase()) && /^[\p{L}\p{N}]/u.test(value.slice(prefix.length)))) return true
  return words(keywords).some((word) => value === word.toLowerCase() || value.startsWith(`${word.toLowerCase()} `))
}
export function recordGroupMessage({ group, participants, text }) {
  if (!data.groups[group]?.enabled || !isCommand(text)) return
  const keys = [...new Set((participants || []).map(idKey).filter(Boolean))]
  if (!keys.length) return
  const bucket = (data.usage[group] = data.usage[group] || {})
  for (const key of keys) bucket[key] = { count: (bucket[key]?.count || 0) + 1, last: Date.now() }
  usageDirty = true
}
setInterval(() => { if (usageDirty) { usageDirty = false; save() } }, 60_000).unref?.()
const usedCommands = (group, member) => {
  const bucket = data.usage[group] || {}
  return [idKey(member.id), member.phone].some((key) => key && bucket[key])
}

const status = { running: false, dryRun: false, lastRun: null, error: null, report: [], log: [] }
// Resultado da última verificação de "pago fora do grupo do plano"
const missingStatus = { running: false, dryRun: false, lastRun: null, error: null, queued: 0, capped: 0, names: [], unknownPlan: [], warnings: [] }

export const getContracts = () => ({
  config: { groups: data.groups, remindHours: data.remindHours, messageDelay: data.messageDelay, offerDailyLimit: data.offerDailyLimit, missingInvite: data.missingInvite, missingDailyLimit: data.missingDailyLimit, commands: data.commands, messages: data.messages },
  status: { ...status, log: status.log.slice(-100) },
  missing: missingStatus,
  joins: Object.values(data.joins).map((join) => ({ name: join.name, group: join.groupName, invited: Boolean(join.invitedAt), since: join.createdAt })),
})

export function setContractsConfig(input) {
  const groups = {}
  for (const [identifier, value] of Object.entries(input?.groups || {})) {
    if (!identifier.endsWith('@g.us')) continue
    // Cliente ativo vira admin por padrão: no grupo fechado só admin fala
    groups[identifier] = { enabled: Boolean(value.enabled), promoteActive: value.promoteActive !== false, reopen: Boolean(value.reopen), offerNonClients: Boolean(value.offerNonClients), offerRequireUsage: value.offerRequireUsage !== false }
  }
  const text = (value, fallback) => (typeof value === 'string' && value.trim() ? value.slice(0, 2000) : fallback)
  data = {
    ...data,
    groups,
    commands: { prefixes: String(input?.commands?.prefixes ?? data.commands?.prefixes ?? defaults.commands.prefixes).slice(0, 200), keywords: String(input?.commands?.keywords ?? data.commands?.keywords ?? defaults.commands.keywords).slice(0, 500) },
    offerDailyLimit: Math.min(200, Math.max(1, Number(input?.offerDailyLimit) || defaults.offerDailyLimit)),
    missingInvite: Boolean(input?.missingInvite),
    missingDailyLimit: Math.min(100, Math.max(1, Number(input?.missingDailyLimit) || defaults.missingDailyLimit)),
    remindHours: Math.min(168, Math.max(1, Number(input?.remindHours) || defaults.remindHours)),
    messageDelay: {
      min: Math.max(5, Number(input?.messageDelay?.min) || defaults.messageDelay.min),
      max: Math.max(Math.max(5, Number(input?.messageDelay?.min) || defaults.messageDelay.min), Number(input?.messageDelay?.max) || defaults.messageDelay.max),
    },
    messages: {
      mention: text(input?.messages?.mention, defaults.messages.mention),
      private: text(input?.messages?.private, defaults.messages.private),
      released: text(input?.messages?.released, defaults.messages.released),
      invite: text(input?.messages?.invite, defaults.messages.invite),
      missing: text(input?.messages?.missing, defaults.messages.missing),
      welcome: text(input?.messages?.welcome, defaults.messages.welcome),
      wrongPlan: text(input?.messages?.wrongPlan, defaults.messages.wrongPlan),
      offer: text(input?.messages?.offer, defaults.messages.offer),
    },
  }
  save()
  return getContracts()
}

// Situação do contrato de cada participante NESTE grupo (groupKind: 'sawney' | 'placa' | 'painel' | null)
//   active     contrato em dia e o plano cobre este grupo (parceiro conta como ativo em qualquer grupo)
//   expired    contrato vencido
//   none       não é cliente (sem contrato nenhum)
//   noplan     é cliente mas está sem plano
//   wrongPlan  contrato ativo, mas o plano não inclui este grupo (ex.: só Sawney, dentro do grupo de Placa)
//   exempt     dono do grupo, este número ou equipe (ADMIN_KEEP): nunca é mexido
//   unresolved WhatsApp esconde o número: não dá para saber, não é mexido
export function contractOf(member, clients, me = [], groupKind = null) {
  if (member.admin === 'superadmin' || me.includes(base(member.id))) return { kind: 'exempt' }
  if (!member.phone) return { kind: 'unresolved' }
  if (isKept(member.phone)) return { kind: 'exempt' }
  const trial = activeTrial(member.phone)
  if (trial) return { kind: 'active', trial }
  const matches = clients.filter((client) => client.due && !String(client.phone).endsWith('@g.us') && tail(client.phone) === tail(member.phone))
  if (!matches.length) return { kind: 'none' }
  // Número repetido na lista: vale o cadastro com vencimento mais longe
  const client = matches.reduce((best, item) => (item.due > best.due ? item : best))
  if (client.plan === 'Parceiro') return { kind: 'active', client }
  if (!client.plan) return { kind: 'noplan', client }
  const days = daysLeft(client.due)
  if (days < 0) return { kind: 'expired', client, days }
  if (!planCoversGroup(client.plan, groupKind)) return { kind: 'wrongPlan', client, days }
  return { kind: 'active', client, days }
}

// Decide o que fazer em um grupo (sem executar nada)
export function planGroup(members, clients, me, options = {}, groupKind = null) {
  const violators = []
  const demote = []
  const promote = []
  const wrongPlan = []
  let unresolved = 0
  for (const member of members) {
    const contract = contractOf(member, clients, me, groupKind)
    if (contract.kind === 'unresolved') { unresolved++; continue }
    if (contract.kind === 'exempt') continue
    if (contract.kind === 'active') {
      if (options.promoteActive && !member.admin) promote.push({ member, ...contract })
      continue
    }
    if (contract.kind === 'wrongPlan') { wrongPlan.push({ member, ...contract }); continue }
    violators.push({ member, ...contract })
    if (member.admin === 'admin') demote.push({ member, ...contract })
  }
  return { violators, demote, promote, wrongPlan, unresolved }
}

const firstName = (name) => {
  const word = String(name || '').match(/\p{L}[\p{L}'-]*/u)?.[0]
  return word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : 'cliente'
}
const dateText = (due) => new Date(`${due}T12:00:00`).toLocaleDateString('pt-BR')
const render = (template, vars) => String(template).replace(/\{(\w+)\}/g, (match, key) => (key in vars ? vars[key] : match))
// Só aparece no painel (nunca no grupo): nome do cadastro ou, se não for cliente, o número
const label = (item) => item.client?.name || (item.member.phone ? `+${item.member.phone}` : 'Sem cadastro')

const randomWait = ({ min, max }) => wait((min + Math.random() * (max - min)) * 1000)

// Qualquer mensagem que sai pelo WhatsApp (privada ou no grupo) passa por aqui: a partir da 2ª,
// espera um tempo sorteado antes de mandar. `throttle` é compartilhado entre grupos e convites
// numa mesma rodada, para o total continuar espaçado mesmo quando envolve várias pessoas.
const sendThrottled = async (throttle, msgPause, dryRun, send) => {
  if (throttle.sent > 0 && !dryRun) await msgPause()
  if (!dryRun) throttle.sent++
  return send()
}

// Executa (ou simula) o monitoramento de um grupo. `api` permite testar sem WhatsApp.
// `pause` espaça as ações no grupo (promover/rebaixar); `msgPause` e `throttle` espaçam cada mensagem enviada a uma pessoa —
// é isso que evita mandar mensagem em massa sem delay e correr risco de banimento.
export async function processGroup({ identifier, name }, options, clients, memory, dryRun, api = whatsapp, pause = () => wait(2000 + Math.random() * 2500), msgPause = () => randomWait(options.messageDelay || { min: 25, max: 60 }), throttle = { sent: 0 }, expiredNotified = {}, noneSeen = {}) {
  const line = { group: name, violators: 0, mentioned: 0, closed: false, demoted: 0, privates: 0, promoted: 0, released: 0, offered: 0, offerCapped: false, offerNoUsage: 0, autoApproved: 0, wrongPlan: 0, reopened: false, failed: 0, unresolved: 0, warning: null, names: [] }
  const logs = []
  const note = (entry) => {
    logs.push({ at: Date.now(), group: name, dryRun, ...entry })
    if (dryRun) return
    const what = { mention: 'marcou no grupo quem está sem contrato', close: 'fechou o grupo para mensagens', reopen: 'reabriu o grupo', demote: 'tirou o admin de', promote: 'deixou como admin', private: 'avisou no privado', released: 'liberou e avisou', wrongPlan: 'avisou que o plano não cobre este grupo:', offer: 'ofereceu o serviço a', autoApprove: 'aprovou o pedido de entrada de', aguardando: 'aguardando 8 min antes de tirar o admin de' }[entry.action] || entry.action
    logActivity(entry.error ? 'erro' : 'grupos', `[${name}] ${what}${entry.name ? ` ${entry.name}` : ''}`, entry.error ? `Falhou: ${entry.error}` : (entry.kind ? `Situação: ${entry.kind}` : ''), { group: identifier, who: entry.name || '', by: 'sistema' })
  }
  const sendPrivate = (phone, text) => sendThrottled(throttle, msgPause, dryRun, () => api.sendPrivate(phone, text))
  const groupKind = groupKindOf(name)

  const info = await api.getGroupMembers(identifier)
  if (!info.members.some((member) => info.me.includes(base(member.id)) && member.admin)) {
    line.warning = 'O número conectado não é admin deste grupo, então não consigo marcar, fechar nem mudar admins.'
    return { line, logs }
  }
  const plan = planGroup(info.members, clients, info.me, options, groupKind)
  line.violators = plan.violators.length
  line.unresolved = plan.unresolved
  line.names = plan.violators.map((item) => `${label(item)} (${{ none: 'não é cliente', noplan: 'sem plano', expired: 'vencido' }[item.kind]})`)
  line.wrongPlanNames = plan.wrongPlan.map((item) => `${label(item)} (plano ${item.client.plan})`)

  // Quem deixou de ser irregular sai do "já avisados", para ser avisado de novo se voltar a vencer
  const still = new Set(plan.violators.map((item) => base(item.member.id)))
  const regularized = Object.keys(memory).filter((key) => !still.has(key))
  for (const key of regularized) delete memory[key]
  // Quem NÃO está na lista de clientes só perde o admin se continuar assim por alguns minutos seguidos. Se a lista
  // estiver momentaneamente errada (aba antiga do navegador sobrescrevendo, cadastro recém-feito ainda chegando),
  // um cliente em dia não é rebaixado por engano.
  const noneNow = new Set(plan.violators.filter((item) => item.kind === 'none').map((item) => base(item.member.id)))
  for (const key of Object.keys(noneSeen)) if (!noneNow.has(key)) delete noneSeen[key]
  // Quem regularizou pode ser avisado de novo num vencimento futuro
  for (const key of Object.keys(expiredNotified)) if (!still.has(key)) delete expiredNotified[key]
  const contact = api.getConnection?.().number
  const contactText = contact ? `https://wa.me/${contact}` : 'no meu privado'

  const step = async (action, run, extra = {}) => {
    try { if (!dryRun) await run(); note({ action, ...extra }); return true } catch (error) { line.failed++; note({ action, error: error.message, ...extra }); return false }
  }

  // 1) Mensagem no grupo marcando só quem está irregular (sem escrever número: usa a marcação @)
  const remindMs = (options.remindHours || 24) * 3600_000
  const fresh = plan.violators.filter((item) => Date.now() - (memory[base(item.member.id)] || 0) > remindMs)
  for (let start = 0; start < fresh.length; start += chunkSize) {
    const part = fresh.slice(start, start + chunkSize)
    // Marcação OCULTA: as pessoas são marcadas (recebem a notificação), mas a mensagem não mostra nome nem número.
    // Se um texto antigo ainda tiver {lista}, ela é removida.
    const text = render(options.messages.mention, { lista: '', contato: contactText }).replace(/\n{3,}/g, '\n\n').trim()
    const ok = await step('mention', () => api.mentionInGroup(identifier, text, part.map((item) => item.member.id)), { count: part.length })
    if (ok) { line.mentioned += part.length; if (!dryRun) for (const item of part) memory[base(item.member.id)] = Date.now() }
    if (!dryRun && start + chunkSize < fresh.length) await pause()
  }

  // 2) Fecha o grupo (só admins falam) enquanto houver irregular
  if (plan.violators.length && !info.announce) {
    line.closed = await step('close', () => api.setGroupAnnounce(identifier, true))
  }

  // 3) Admin só para quem tem contrato ativo: tira o admin de quem não está ativo e avisa no privado quem venceu
  for (const item of plan.demote) {
    if (item.kind === 'none' && !dryRun && !recentTrial(item.member.phone)) {
      const seenKey = base(item.member.id)
      noneSeen[seenKey] = noneSeen[seenKey] || Date.now()
      if (Date.now() - noneSeen[seenKey] < noneGraceMs) { note({ action: 'aguardando', name: label(item), kind: item.kind }); continue }
    }
    const ok = await step('demote', () => api.setGroupAdmin(identifier, item.member.id, false), { name: label(item), kind: item.kind })
    if (!ok) continue
    line.demoted++
    if (!dryRun) await pause()
    // Avisa uma vez só por vencimento (por grupo): não repete a cada verificação, mesmo que a pessoa volte a ser admin
    const noticeKey = base(item.member.id)
    if (item.kind === 'expired' && item.client && expiredNotified[noticeKey] !== item.client.due) {
      const text = render(options.messages.private, { nome: firstName(item.client.name), vencimento: dateText(item.client.due), grupo: name })
      if (await step('private', () => sendPrivate(item.member.phone, text), { name: label(item) })) { line.privates++; if (!dryRun) expiredNotified[noticeKey] = item.client.due }
    }
  }

  // 3b) Opcional: oferece o serviço no privado a quem NÃO é cliente. Cada mensagem passa pelo delay (sendPrivate),
  // cada número recebe no máximo uma oferta a cada 30 dias e há um teto de ofertas por 24h — tudo para não parecer spam.
  if (options.offerNonClients) {
    const now = Date.now()
    data.offerSent = (data.offerSent || []).filter((at) => now - at < 86400_000)
    for (const item of plan.violators) {
      if (item.kind !== 'none' || !item.member.phone || !whatsapp.isBrazilian(item.member.phone)) continue
      // Só oferece a quem já mostrou interesse usando os comandos do bot neste grupo (a menos que a opção esteja desligada)
      if (options.offerRequireUsage !== false && !usedCommands(identifier, item.member)) { line.offerNoUsage++; continue }
      const key = tail(item.member.phone)
      if (now - (data.offered[key] || 0) < offerCooldownMs) continue
      if (data.offerSent.length + (dryRun ? line.offered : 0) >= (data.offerDailyLimit || defaults.offerDailyLimit)) { line.offerCapped = true; break }
      const text = render(options.messages.offer, { saudacao: greetings[Math.floor(Math.random() * greetings.length)], grupo: name, planos: planLines(), contato: contactText })
      if (await step('offer', () => sendPrivate(item.member.phone, text), { name: label(item), kind: item.kind })) {
        line.offered++
        // Grava na hora: se o servidor reiniciar no meio da rodada, o número não recebe a oferta de novo
        if (!dryRun) { data.offered[key] = Date.now(); data.offerSent.push(Date.now()); save() }
      }
    }
  }

  // 4) Cliente com contrato ativo vira admin (no grupo fechado só admin fala)
  const promotedKeys = new Set()
  for (const item of plan.promote) {
    if (await step('promote', () => api.setGroupAdmin(identifier, item.member.id, true), { name: label(item) })) { line.promoted++; promotedKeys.add(base(item.member.id)); if (!dryRun) await pause() }
  }

  // 4b) Quem estava irregular, pagou e agora está ativo: avisa no privado que foi liberado
  for (const key of regularized) {
    const member = info.members.find((entry) => base(entry.id) === key)
    if (!member) continue
    const contract = contractOf(member, clients, info.me, groupKind)
    if (contract.kind !== 'active' || !contract.client || !(member.admin || promotedKeys.has(key))) continue
    const text = render(options.messages.released, { nome: firstName(contract.client.name), vencimento: dateText(contract.client.due), grupo: name })
    if (await step('released', () => sendPrivate(member.phone, text), { name: label(contract) })) line.released = (line.released || 0) + 1
  }

  // 4c) Contrato ativo, mas o plano não cobre este grupo específico (ex.: só Sawney no grupo de Placa):
  // só tira o admin (se tiver). Não manda mensagem nenhuma: a pessoa continua no grupo, sem ser administradora.
  line.wrongPlan = plan.wrongPlan.length
  for (const item of plan.wrongPlan) {
    if (item.member.admin === 'admin') {
      if (await step('demote', () => api.setGroupAdmin(identifier, item.member.id, false), { name: label(item), kind: item.kind })) { line.demoted++; if (!dryRun) await pause() }
    }
  }

  // 5) Grupo com "aprovar novos membros" ligado (no próprio WhatsApp): quem pediu para entrar e já tem
  // contrato ativo (e o plano cobre este grupo) é aprovado sozinho. O resto fica pendente, para você decidir.
  if (info.joinApprovalMode) {
    let pending = []
    try { pending = await api.getPendingRequests(identifier) } catch (error) { note({ action: 'pendingList', error: error.message }) }
    for (const request of pending) {
      const contract = contractOf({ phone: request.phone, admin: null }, clients, info.me, groupKind)
      if (contract.kind !== 'active') continue
      const ok = await step('autoApprove', () => api.approveJoinRequest(identifier, request.jid), { name: label(contract) })
      if (ok) { line.autoApproved = (line.autoApproved || 0) + 1; if (!dryRun) await pause() }
    }
  }

  // 6) Opcional: reabre quando todos regularizaram
  if (options.reopen && !plan.violators.length && info.announce) {
    line.reopened = await step('reopen', () => api.setGroupAnnounce(identifier, false))
  }
  return { line, logs }
}

const api = { ...whatsapp, sendPrivate: (phone, text) => whatsapp.sendMessage({ to: phone, text }) }

// Sawney e Sawney + Placa dão acesso a UM grupo específico. Painel dá acesso a TODOS os grupos de
// consulta monitorados — por isso retorna uma lista, não um grupo só.
export function pickGroupsForClient(planName, groups) {
  const coverage = planCoverage(planName) // null = Painel ou plano não reconhecido -> acesso a todos
  if (!coverage) return groups
  const matches = coverage.map((kind) => groups.find((group) => groupKindOf(group.name) === kind)).filter(Boolean)
  if (matches.length) return matches
  // Nunca convida para um grupo de outro tipo (Sawney não pode ir para o de placas). O plano B só vale
  // quando nenhum grupo monitorado tem nome reconhecível (não dá para saber qual é qual).
  return groups.some((group) => groupKindOf(group.name)) ? [] : (groups.length ? [groups[0]] : [])
}

// Cliente pagou. Se JÁ estiver no grupo certo, não faz nada aqui — o runContracts normal só coloca como admin
// (é o que o rerun logo em seguida cuida). Se NÃO estiver, manda o link e passa a acompanhar até a pessoa entrar.
// Precisa checar o grupo na hora para saber qual dos dois casos é — por isso só age com o WhatsApp conectado.
export async function handleNewPayment({ phone, name, plan }, api2 = api) {
  const key = tail(phone)
  if (!key || isKept(phone)) return
  const connectionStatus = (api2.getConnection ? api2.getConnection() : whatsapp.getConnection()).status
  if (connectionStatus !== 'connected') return
  const monitored = (getSnapshot().groups || []).filter((group) => data.groups[group.identifier]?.enabled && String(group.identifier).endsWith('@g.us'))
  const targets = pickGroupsForClient(plan, monitored)
  if (!targets.length) return
  let changed = false
  // Um pedido por grupo (ex.: Painel = todos): cada um é acompanhado à parte, sem duplicar convite no mesmo grupo.
  for (const target of targets) {
    const mapKey = `${key}:${target.identifier}`
    if (data.joins[mapKey]) continue
    try {
      const info = await api2.getGroupMembers(target.identifier)
      if (info.members.some((member) => tail(member.phone) === key)) continue
      data.joins[mapKey] = { phone: String(phone).replace(/\D/g, ''), name: name || 'Cliente', plan, groupIdentifier: target.identifier, groupName: target.name, invitedAt: null, createdAt: Date.now() }
      changed = true
    } catch (error) { console.error('Convite ao grupo:', error.message) }
  }
  if (changed) { save(); await processJoins(false, api2) }
}

const joinExpiryMs = 14 * 86400000

// Confere os convites pendentes: manda o link a quem ainda não recebeu, aprova quem pediu entrada
// (grupos com aprovação obrigatória) e, assim que a pessoa está dentro, promove a admin e avisa no grupo.
let joinsRunning = false
export async function processJoins(dryRun, api2 = api, msgPause = () => randomWait(data.messageDelay), throttle = { sent: 0 }) {
  const connectionStatus = (api2.getConnection ? api2.getConnection() : whatsapp.getConnection()).status
  if (connectionStatus !== 'connected') return []
  // Isso roda tanto na hora do pagamento quanto sozinho a cada 2 minutos — sem essa trava, se caíssem juntos,
  // os dois mandavam o mesmo convite (mensagem duplicada). Se já tem uma rodada rolando, essa aqui só espera
  // a próxima (nada se perde, o convite continua pendente até ser processado).
  if (joinsRunning) return []
  joinsRunning = true
  try {
    const clients = liveClients()
    const results = []
    for (const [key, join] of Object.entries(data.joins)) {
      if (Date.now() - join.createdAt > joinExpiryMs) { delete data.joins[key]; results.push({ action: 'expired', name: join.name, group: join.groupName }); continue }
      try {
        const info = await api2.getGroupMembers(join.groupIdentifier)
        const memberEntry = info.members.find((member) => tail(member.phone) === key)
        if (memberEntry) {
          const client = clients.find((item) => !String(item.phone).endsWith('@g.us') && tail(item.phone) === key)
          if (!dryRun) {
            if (!memberEntry.admin) await sendThrottled(throttle, msgPause, dryRun, () => api2.setGroupAdmin(join.groupIdentifier, memberEntry.id, true))
            const welcomeText = render(data.messages.welcome, { nome: firstName(join.name), grupo: join.groupName, mencao: `@${base(memberEntry.id)}` })
            await sendThrottled(throttle, msgPause, dryRun, () => api2.mentionInGroup(join.groupIdentifier, welcomeText, [memberEntry.id]))
            // Quem já estava pago e só entrou pelo link não recebe o "pagamento confirmado" (não pagou agora)
            if (!join.missing) {
              const releaseText = render(data.messages.released, { nome: firstName(join.name), vencimento: client ? dateText(client.due) : '', grupo: join.groupName })
              await sendThrottled(throttle, msgPause, dryRun, () => api2.sendPrivate(join.phone, releaseText))
            }
          }
          results.push({ action: 'joined', name: join.name, group: join.groupName })
          delete data.joins[key]
          continue
        }
        if (!join.invitedAt) {
          const link = await api2.getInviteLink(join.groupIdentifier)
          const text = render(join.missing ? data.messages.missing : data.messages.invite, { nome: firstName(join.name), grupo: join.groupName, link, plano: join.plan || '', vencimento: join.due ? dateText(join.due) : '' })
          if (!dryRun) { await sendThrottled(throttle, msgPause, dryRun, () => api2.sendPrivate(join.phone, text)); join.invitedAt = Date.now() }
          results.push({ action: 'invited', name: join.name, group: join.groupName })
        } else if (info.joinApprovalMode) {
          const pending = await api2.getPendingRequests(join.groupIdentifier)
          const request = pending.find((item) => tail(item.phone) === key)
          if (request) {
            if (!dryRun) await sendThrottled(throttle, msgPause, dryRun, () => api2.approveJoinRequest(join.groupIdentifier, request.jid))
            results.push({ action: 'approved', name: join.name, group: join.groupName })
          }
        }
      } catch (error) {
        results.push({ action: 'error', name: join.name, group: join.groupName, error: error.message })
      }
    }
    if (!dryRun) save()
    return results
  } finally { joinsRunning = false }
}

// ------------------------------------------------------- Pago, mas fora do grupo do plano
// Cliente com plano em dia que NÃO está no grupo do plano dele recebe o link no privado. Usa os grupos da lista
// "Grupos monitorados" (estado Monitorando) com nome reconhecível, sem depender do Monitoramento de contratos
// (que fecha grupo e tira admin). Só planos com grupo definido (Sawney, Placa, Sawney + Placa); Painel e planos
// com outro nome só aparecem no relatório, para você decidir. Cada convite vira um pedido em data.joins, que o
// processJoins já sabe enviar (com pausa entre mensagens) e acompanhar até a pessoa entrar.
const missingRemindMs = 7 * 86400_000
const missingMaxContacts = 2
export async function runMissingCheck({ dryRun = false } = {}, api2 = api) {
  if (missingStatus.running) throw new Error('Já existe uma verificação em andamento.')
  if ((api2.getConnection ? api2.getConnection() : whatsapp.getConnection()).status !== 'connected') throw new Error('WhatsApp não está conectado.')
  if (!liveClients().length) throw new Error('O servidor ainda não recebeu a sua lista de clientes. Abra o sistema no navegador (Ctrl+F5) e tente de novo.')
  Object.assign(missingStatus, { running: true, dryRun, error: null })
  const result = { queued: 0, capped: 0, names: [], unknownPlan: [], warnings: [] }
  try {
    const groups = (getSnapshot().groups || []).filter((group) => group.state === 'Monitorando' && String(group.identifier).endsWith('@g.us') && groupKindOf(group.name))
    if (!groups.length) result.warnings.push('Nenhum grupo em "Monitorando" com nome de Sawney ou Placa.')
    const membersOf = new Map()
    for (const group of groups) {
      try {
        const info = await api2.getGroupMembers(group.identifier)
        membersOf.set(group.identifier, info)
        const hidden = info.members.filter((member) => !member.phone && member.admin !== 'superadmin').length
        if (hidden) result.warnings.push(`${group.name}: ${hidden} membro(s) com número oculto — se um cliente estiver entre eles, pode receber o link mesmo já estando no grupo.`)
      } catch (error) { result.warnings.push(`${group.name}: não consegui ler o grupo (${error.message}).`) }
    }
    data.missingLog = (data.missingLog || []).filter((at) => Date.now() - at < 86400_000)
    let room = Math.max(0, (data.missingDailyLimit || defaults.missingDailyLimit) - data.missingLog.length)
    // Um cadastro por número: o de vencimento mais longo
    const byPhone = new Map()
    for (const client of liveClients()) {
      if (!client.due || String(client.phone).endsWith('@g.us')) continue
      const key = tail(client.phone)
      if (key.length !== 8) continue
      if (!byPhone.has(key) || client.due > byPhone.get(key).due) byPhone.set(key, client)
    }
    for (const [key, client] of byPhone) {
      const phone = normalizePhone(client.phone)
      if (isKept(phone) || client.plan === 'Parceiro' || daysLeft(client.due) < 0 || !whatsapp.isBrazilian(phone)) continue
      if (!planCoverage(client.plan)) { result.unknownPlan.push(`${client.name} (${client.plan || 'sem plano'})`); continue }
      for (const target of pickGroupsForClient(client.plan, groups)) {
        const info = membersOf.get(target.identifier)
        if (!info || info.members.some((member) => tail(member.phone) === key)) continue
        const mapKey = `${key}:${target.identifier}`
        const previous = data.missingNotified[mapKey]
        if (data.joins[mapKey] || (previous && (previous.count >= missingMaxContacts || Date.now() - previous.last < missingRemindMs))) continue
        if (room <= 0) { result.capped++; continue }
        room--
        result.queued++
        result.names.push(`${client.name} (${client.plan}) → ${target.name}`)
        if (dryRun) continue
        data.joins[mapKey] = { phone, name: client.name || 'Cliente', plan: client.plan, due: client.due, groupIdentifier: target.identifier, groupName: target.name, invitedAt: null, createdAt: Date.now(), missing: true }
        data.missingNotified[mapKey] = { count: (previous?.count || 0) + 1, last: Date.now() }
        data.missingLog.push(Date.now())
        logActivity('grupos', `Pago fora do grupo: ${client.name} → ${target.name}`, `Plano ${client.plan}, vence em ${dateText(client.due)}. O link do grupo será enviado no privado.`, { group: target.identifier, who: phone, by: 'sistema' })
      }
    }
    if (!dryRun && result.queued) { save(); processJoins(false).catch((error) => console.error('Convites:', error.message)) }
  } catch (error) { missingStatus.error = error.message }
  Object.assign(missingStatus, { running: false, lastRun: Date.now(), ...result })
  return missingStatus
}

export function runContracts({ dryRun = false } = {}) {
  if (status.running) throw new Error('Já existe uma verificação em andamento.')
  if (whatsapp.getConnection().status !== 'connected') throw new Error('WhatsApp não está conectado.')
  const snapshot = { ...getSnapshot(), clients: liveClients() }
  // Sem lista de clientes todo mundo pareceria "não cliente": nunca age assim
  if (!snapshot.clients.length) throw new Error('O servidor ainda não recebeu a sua lista de clientes. Abra o sistema no navegador (Ctrl+F5) e tente de novo.')
  const active = (snapshot.groups || []).filter((group) => data.groups[group.identifier]?.enabled && String(group.identifier).endsWith('@g.us'))
  if (!active.length) throw new Error('Nenhum grupo com o monitoramento ligado.')
  Object.assign(status, { running: true, dryRun, error: null, report: [] })
  if (!dryRun) logActivity('sistema', 'Verificação dos contratos iniciada', `${active.length} grupo(s) monitorado(s)`)
  ;(async () => {
    try {
      // Um contador só para toda a rodada (todos os grupos + convites): cada mensagem espera a partir da 2ª,
      // então o espaçamento vale para o total, não fica curto entre o fim de um grupo e o começo do outro.
      const throttle = { sent: 0 }
      for (const group of active) {
        const options = { ...data.groups[group.identifier], remindHours: data.remindHours, messageDelay: data.messageDelay, messages: data.messages }
        data.mentioned[group.identifier] = data.mentioned[group.identifier] || {}
        data.expiredNotified[group.identifier] = data.expiredNotified[group.identifier] || {}
        data.noneSeen[group.identifier] = data.noneSeen[group.identifier] || {}
        try {
          const { line, logs } = await processGroup(group, options, snapshot.clients, data.mentioned[group.identifier], dryRun, api, undefined, undefined, throttle, data.expiredNotified[group.identifier], data.noneSeen[group.identifier])
          status.report.push(line)
          status.log.push(...logs)
        } catch (error) {
          status.report.push({ group: group.name, warning: `Não consegui processar o grupo: ${error.message}` })
        }
      }
      try {
        const joinResults = await processJoins(dryRun, api, undefined, throttle)
        status.log.push(...joinResults.map((entry) => ({ at: Date.now(), dryRun, action: entry.action, name: entry.name, group: entry.group, error: entry.error })))
      } catch (error) { status.report.push({ group: '(convites pendentes)', warning: error.message }) }
      status.log = status.log.slice(-300)
      if (!dryRun) save()
    } catch (error) { status.error = error.message }
    Object.assign(status, { running: false, lastRun: Date.now() })
    if (!dryRun) logActivity('sistema', 'Verificação dos contratos concluída', status.report.map((line) => `${line.group}: ${line.warning || `${line.violators} irregulares, ${line.demoted} sem admin, ${line.promoted} promovidos`}`).join(' · '))
    if (rerun) { rerun = false; setTimeout(requestContractsRun, 3000) }
  })()
  return getContracts()
}

// Pediu para rodar agora (ex.: Pix confirmado). Se já estiver rodando, roda de novo logo depois.
let rerun = false
export function requestContractsRun() {
  if (whatsapp.getConnection().status !== 'connected') return
  if (!Object.values(data.groups).some((group) => group.enabled)) return
  if (status.running) { rerun = true; return }
  try { runContracts() } catch (error) { console.error('Contratos:', error.message) }
}

// Confere sozinho a cada 10 minutos enquanto houver grupo ligado
export function startContractsScheduler() {
  setInterval(finishTrials, 30_000)
  setInterval(() => {
    if (status.running || whatsapp.getConnection().status !== 'connected') return
    if (!Object.values(data.groups).some((group) => group.enabled)) return
    try { runContracts() } catch (error) { console.error('Contratos:', error.message) }
  }, 10 * 60_000)
  // Pago fora do grupo do plano: confere a cada 30 minutos quando ligado (o teto diário limita os envios)
  setInterval(() => {
    if (!data.missingInvite || missingStatus.running || whatsapp.getConnection().status !== 'connected') return
    runMissingCheck().catch((error) => console.error('Pago fora do grupo:', error.message))
  }, 30 * 60_000)
  // Convites pendentes são conferidos à parte, com mais frequência: assim que a pessoa entra pelo link
  // (ou é aprovada), ela não fica esperando até 10 minutos para virar admin.
  setInterval(() => {
    if (status.running || whatsapp.getConnection().status !== 'connected') return
    if (!Object.keys(data.joins).length) return
    processJoins(false).catch((error) => console.error('Convites:', error.message))
  }, 2 * 60_000)
}

// ---------------------------------------------------------------- Testes grátis
// Libera um número por alguns minutos: enquanto o teste vale ele conta como cliente ativo em TODOS os grupos
// monitorados (vira admin e consegue falar mesmo com o grupo fechado). Quando acaba, volta a ser tratado como
// qualquer pessoa sem plano (perde o admin) e recebe um aviso.
const normalizePhone = (input) => { const digits = String(input || '').replace(/\D/g, '').replace(/^0+/, ''); return digits.length === 10 || digits.length === 11 ? `55${digits}` : digits }
const durationText = (minutes) => minutes % 60 === 0 ? `${minutes / 60} hora${minutes === 60 ? '' : 's'}` : `${minutes} minutos`
const monitoredGroups = () => (getSnapshot().groups || []).filter((group) => data.groups[group.identifier]?.enabled && String(group.identifier).endsWith('@g.us'))

export function getTrials() {
  const now = Date.now()
  return {
    active: Object.values(data.trials || {}).filter((trial) => trial.expiresAt > now).map((trial) => ({ ...trial, remainingSeconds: Math.round((trial.expiresAt - now) / 1000) })).sort((a, b) => a.expiresAt - b.expiresAt),
    recent: (data.trialHistory || []).slice(-8).reverse(),
  }
}

export function startTrial({ phone, name, minutes, notify = true, invite = true }) {
  const full = normalizePhone(phone)
  if (!whatsapp.isBrazilian(full)) throw new Error('Informe um número de WhatsApp do Brasil, com DDD.')
  if (isKept(full)) throw new Error('Este número está na lista de protegidos (equipe/bot): o sistema já não mexe nele, não precisa de teste.')
  const length = Math.round(Number(minutes))
  if (!(length >= 5 && length <= 1440)) throw new Error('O teste precisa durar de 5 minutos a 24 horas.')
  if (!Object.values(data.groups).some((group) => group.enabled)) throw new Error('Nenhum grupo está com o monitoramento de contratos ligado. Ligue em Grupos monitorados primeiro.')
  const now = Date.now()
  const trial = { key: tail(full), phone: full, name: String(name || '').trim().slice(0, 80) || 'Cliente', startedAt: now, expiresAt: now + length * 60_000, minutes: length, notify: Boolean(notify) }
  data.trials = { ...(data.trials || {}), [trial.key]: trial }
  save()
  logActivity('grupos', `Teste grátis liberado: ${trial.name} (+${full})`, `Vale por ${durationText(length)}, em todos os grupos monitorados.`, { who: full, by: 'painel' })
  if (whatsapp.getConnection().status === 'connected') {
    ;(async () => {
      try {
        if (trial.notify) {
          const until = new Date(trial.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
          await api.sendPrivate(full, `Olá, ${firstName(trial.name)}! 🎁 Seu teste grátis começou e vale por *${durationText(length)}* (até às ${until}). Você já pode usar todos os grupos. Quando acabar, para continuar é só responder *renovar* que eu gero o Pix. 🙏`)
        }
        if (invite) await inviteToGroups(trial)
      } catch (error) { logActivity('erro', `Teste grátis: falha ao avisar ${trial.name}`, error.message, { who: full }) }
    })()
    requestContractsRun()
  }
  return getTrials()
}

// Manda o link dos grupos monitorados em que a pessoa ainda não está
async function inviteToGroups(trial) {
  for (const group of monitoredGroups()) {
    try {
      const info = await whatsapp.getGroupMembers(group.identifier)
      if (info.members.some((member) => tail(member.phone) === trial.key)) continue
      const link = await whatsapp.getInviteLink(group.identifier)
      await api.sendPrivate(trial.phone, `Para usar o teste grátis, entre no grupo *${group.name}*:\n${link}\n\nAssim que você entrar, eu libero seu acesso. 🙏`)
      await wait(3000 + Math.random() * 3000)
    } catch (error) { logActivity('erro', `Teste grátis: não consegui convidar para ${group.name}`, error.message, { who: trial.phone }) }
  }
}

export function cancelTrial(key) {
  const trial = data.trials?.[key]
  if (!trial) throw new Error('Teste não encontrado.')
  trial.expiresAt = Date.now()
  save()
  finishTrials()
  return getTrials()
}

// Fecha os testes que acabaram: avisa a pessoa e roda a verificação para tirar o admin logo
export function finishTrials() {
  const now = Date.now()
  const done = Object.values(data.trials || {}).filter((trial) => trial.expiresAt <= now)
  if (!done.length) return
  for (const trial of done) {
    delete data.trials[trial.key]
    data.trialHistory = [...(data.trialHistory || []), { key: trial.key, name: trial.name, phone: trial.phone, minutes: trial.minutes, startedAt: trial.startedAt, endedAt: now }].slice(-50)
    logActivity('grupos', `Teste grátis terminou: ${trial.name} (+${trial.phone})`, 'Volta a ser tratado como quem não tem plano (perde o admin nos grupos).', { who: trial.phone, by: 'sistema' })
    if (trial.notify && whatsapp.getConnection().status === 'connected') {
      api.sendPrivate(trial.phone, `Olá, ${firstName(trial.name)}! Seu teste grátis terminou. 😊 Gostou? Para continuar usando os grupos é só responder *renovar* que eu gero o Pix na hora. 🙏`).catch((error) => logActivity('erro', `Teste grátis: falha ao avisar o fim para ${trial.name}`, error.message, { who: trial.phone }))
    }
  }
  save()
  requestContractsRun()
}
