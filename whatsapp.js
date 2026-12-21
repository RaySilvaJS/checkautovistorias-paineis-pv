import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion, generateWAMessageFromContent, proto, useMultiFileAuthState } from '@whiskeysockets/baileys'
import QRCode from 'qrcode'
import pino from 'pino'
import { logActivity } from './activity.js'
import { createCampaignEngine } from './campaigns.js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const authDir = '.wa-auth'
const logger = pino({ level: 'silent' })
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let socket = null
let starting = false
let manualStop = false
const connection = { status: 'disconnected', qr: null, since: null, number: null }

let incomingHandler = null
export const onIncomingMessage = (handler) => { incomingHandler = handler }
// Chamado quando uma pessoa (não o sistema) escreve para um cliente pelo próprio WhatsApp
let manualHandler = null
export const onManualMessage = (handler) => { manualHandler = handler }
const botSent = new Set()
const eventsFile = 'data/admin-events.json'
let adminEvents = []
try { if (existsSync(eventsFile)) adminEvents = JSON.parse(readFileSync(eventsFile, 'utf8')) } catch { adminEvents = [] }
function recordAdminEvent(entry) {
  if (!['promote', 'demote', 'remove', 'add'].includes(entry.action)) return
  adminEvents.push(entry)
  adminEvents = adminEvents.slice(-500)
  const verb = { promote: 'virou admin', demote: 'perdeu o admin', remove: 'saiu / foi removido do grupo', add: 'entrou no grupo' }[entry.action]
  logActivity('grupos', `${entry.participants.map((item) => `+${item.phone || item.id}`).join(', ')} ${verb}`, `Feito por: ${entry.bySystem ? 'ESTE SISTEMA' : entry.sameAccount ? 'OUTRO APARELHO OU SISTEMA LIGADO NO MESMO NÚMERO (não foi este sistema)' : entry.author ? `+${entry.author} (outra pessoa ou outro bot)` : 'não informado'}`, { group: entry.group, who: entry.participants.map((item) => item.phone || item.id).join(' '), by: entry.bySystem ? 'sistema' : 'outro' })
  try { mkdirSync('data', { recursive: true }); writeFileSync(eventsFile, JSON.stringify(adminEvents)) } catch { /* sem disco */ }
}
export const getAdminEvents = () => adminEvents
const seenIds = new Set()
// Nome que a pessoa usa no WhatsApp (o "pushname"), guardado sempre que aparece numa mensagem (privada ou de grupo) ou na
// agenda do número conectado. Serve para chamar pelo nome quem não tem nome no cadastro. Chaves: final do número e id (LID).
const namesFile = 'data/push-names.json'
let pushNames = {}
try { if (existsSync(namesFile)) pushNames = JSON.parse(readFileSync(namesFile, 'utf8')) } catch { pushNames = {} }
let namesDirty = false
setInterval(() => { if (!namesDirty) return; namesDirty = false; try { mkdirSync('data', { recursive: true }); writeFileSync(namesFile, JSON.stringify(pushNames)) } catch { /* sem disco */ } }, 15_000).unref?.()
const cleanName = (value) => String(value || '').replace(/[\s\u200B-\u200F\u2060\uFEFF]+/g, ' ').trim()
function rememberName(ids, name) {
  const clean = cleanName(name)
  if (!clean || clean.length < 2) return
  for (const id of ids) {
    const base = String(id || '').split('@')[0].split(':')[0]
    for (const key of [base ? `id:${base}` : '', /^\d{10,15}$/.test(base) ? `tel:${base.slice(-8)}` : '']) if (key && pushNames[key] !== clean) { pushNames[key] = clean; namesDirty = true }
  }
}
export const pushNameOf = (...ids) => { for (const id of ids) { const base = String(id || '').split('@')[0].split(':')[0]; if (!base) continue; const found = pushNames[`id:${base}`] || (/^\d{10,15}$/.test(base) ? pushNames[`tel:${base.slice(-8)}`] : ''); if (found) return found } return '' }
export const getSavedContacts = () => {
  const ownNumber = String(connection.number || '').replace(/\D/g, '')
  const contacts = new Map()
  for (const [key, name] of Object.entries(pushNames)) {
    const match = key.match(/^id:(\d{10,15})$/)
    if (!match || match[1] === ownNumber || !name) continue
    contacts.set(match[1], { name, phone: match[1] })
  }
  return [...contacts.values()].sort((a, b) => a.name.localeCompare(b.name))
}
// O que ESTE sistema pediu ao WhatsApp (promover/rebaixar). O WhatsApp informa só a conta que fez a mudança, e outros
// aparelhos ou sistemas ligados no mesmo número aparecem como a mesma conta — comparar com esta lista separa os dois casos.
const ownAdminCalls = []
const madeByThisSystem = (entry) => { const now = Date.now(); while (ownAdminCalls.length && now - ownAdminCalls[0].at > 5 * 60_000) ownAdminCalls.shift(); return ownAdminCalls.some((call) => call.group === entry.group && call.action === entry.action && entry.participants.some((item) => item.raw === call.id || item.phone === call.id || item.id === call.id) && Math.abs(entry.at - call.at) < 3 * 60_000) }
const queues = new Map()
// Mensagens de grupo (quem escreveu e o texto) — usado para saber quem usa os comandos do bot
let groupHandler = null
export const onGroupMessage = (handler) => { groupHandler = handler }

export const getConnection = () => ({ ...connection })

export async function connect() {
  if (starting || connection.status === 'connected') return
  starting = true
  manualStop = false
  connection.status = 'connecting'
  try {
    const { state, saveCreds } = await useMultiFileAuthState(authDir)
    const { version } = await fetchLatestBaileysVersion()
    socket = makeWASocket({ version, auth: state, logger, browser: ['Checkauto', 'Chrome', '1.0.0'], markOnlineOnConnect: false, syncFullHistory: false })
    const sock = socket
    // Anota o id de tudo que o SISTEMA envia, para distinguir de uma mensagem que você digitou à mão
    const rawSend = sock.sendMessage.bind(sock)
    sock.sendMessage = async (...args) => {
      const target = String(args[0] || '')
      const body = args[1]?.text || args[1]?.caption || (args[1]?.image ? '[imagem]' : '')
      const isGroup = target.endsWith('@g.us')
      let sent
      try { sent = await rawSend(...args) } catch (error) { logActivity('erro', `Falha ao enviar para ${isGroup ? 'grupo' : `+${target.split('@')[0]}`}`, error.message, { group: isGroup ? target : undefined, who: target.split('@')[0] }); throw error }
      if (sent?.key?.id) { botSent.add(sent.key.id); setTimeout(() => botSent.delete(sent.key.id), 10 * 60_000) }
      logActivity('mensagens', isGroup ? 'Mensagem enviada no grupo' : `Mensagem enviada para +${target.split('@')[0]}`, body, { group: isGroup ? target : undefined, who: target.split('@')[0], by: 'sistema' })
      return sent
    }
    sock.ev.on('creds.update', saveCreds)
    // Agenda do número conectado: nome salvo (name) ou nome que a pessoa usa (notify)
    const learnContacts = (contacts) => { for (const contact of contacts || []) rememberName([contact.id, contact.phoneNumber, contact.lid], contact.name || contact.notify || contact.verifiedName) }
    sock.ev.on('contacts.upsert', learnContacts)
    sock.ev.on('contacts.update', learnContacts)
    // Diário de mudanças de admin nos grupos: o WhatsApp informa QUEM fez cada alteração (author). Serve para
    // descobrir se foi este sistema, outro bot ou uma pessoa que tirou o admin de alguém.
    sock.ev.on('group-participants.update', (event) => {
      try {
        const me = [sock.user?.id, sock.user?.lid].filter(Boolean).map((id) => id.split('@')[0].split(':')[0])
        const num = (value) => String(value?.phoneNumber || value?.id || value || '').split('@')[0].split(':')[0]
        const author = num(event.authorPn || event.author)
        const entry = { at: Date.now(), group: event.id, action: event.action, author, authorId: num(event.author), sameAccount: me.includes(num(event.author)) || me.includes(author), participants: (event.participants || []).map((item) => ({ id: num(item), phone: num(item?.phoneNumber), raw: String(item?.id || item).split('@')[0].split(':')[0] })) }
        entry.bySystem = entry.sameAccount && madeByThisSystem(entry)
        recordAdminEvent(entry)
      } catch { /* o diário nunca derruba a conexão */ }
    })
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify' || !incomingHandler) return
      for (const message of messages) {
        if (message.pushName && !message.key.fromMe) rememberName([message.key.participant, message.key.participantAlt, message.key.remoteJid, message.key.remoteJidAlt].filter((id) => id && !String(id).endsWith('@g.us')), message.pushName)
        const jid = message.key.remoteJid
        if (groupHandler && jid?.endsWith('@g.us') && !message.key.fromMe) {
          const body = message.message?.conversation || message.message?.extendedTextMessage?.text || message.message?.imageMessage?.caption || message.message?.videoMessage?.caption
          if (body) { try { groupHandler({ group: jid, participants: [message.key.participant, message.key.participantAlt], text: body }) } catch { /* nunca derruba o recebimento */ } }
          continue
        }
        if (message.key.fromMe && jid && /@(s\.whatsapp\.net|lid)$/.test(jid) && manualHandler) {
          // Mensagem enviada por uma PESSOA (você digitando no celular/WhatsApp Web), não pelo sistema:
          // espera um instante (o id do que o sistema envia só é anotado quando o envio termina) e avisa o robô.
          const content = Object.keys(message.message || {}).filter((key) => !['protocolMessage', 'reactionMessage', 'senderKeyDistributionMessage', 'messageContextInfo'].includes(key))
          if (content.length) {
            await wait(2500)
            if (!botSent.has(message.key.id)) manualHandler({ jid, phone: (message.key.remoteJidAlt || jid).endsWith('@s.whatsapp.net') ? (message.key.remoteJidAlt || jid).split('@')[0] : null })
          }
          continue
        }
        if (message.key.fromMe || !jid || !/@(s\.whatsapp\.net|lid)$/.test(jid)) continue
        const text = message.message?.conversation || message.message?.extendedTextMessage?.text
        if (!text) continue
        // O WhatsApp às vezes entrega a mesma mensagem duas vezes; e duas mensagens seguidas ("sawney" e "1")
        // chegam quase juntas. Ignora repetidas e atende cada conversa em fila, uma mensagem por vez.
        if (message.key.id) { if (seenIds.has(message.key.id)) continue; seenIds.add(message.key.id); setTimeout(() => seenIds.delete(message.key.id), 10 * 60_000) }
        const phone = (message.key.remoteJidAlt || jid).endsWith('@s.whatsapp.net') ? (message.key.remoteJidAlt || jid).split('@')[0] : null
        const name = String(message.pushName || '').replace(/[\s​-‏⁠﻿]+/g, ' ').trim()
        const turn = (queues.get(jid) || Promise.resolve()).then(async () => {
          try {
            logActivity('mensagens', `Mensagem recebida de ${name ? `${name} ` : ''}+${phone || jid.split('@')[0]}`, text, { who: phone || jid.split('@')[0], by: 'cliente' })
            const replies = await incomingHandler({ jid, phone, name, text })
            if (!replies?.length) logActivity('mensagens', `Robô não respondeu a +${phone || jid.split('@')[0]}`, 'Nenhuma regra ou palavra-chave se aplicou a essa mensagem (ou a conversa está com você).', { who: phone || jid.split('@')[0], by: 'sistema' })
            for (const reply of replies || []) {
              await sock.sendPresenceUpdate('composing', jid)
              await wait(1200 + Math.random() * 1500)
              if (reply && typeof reply === 'object' && reply.pixCode) {
                try { await sendPixButton(jid, reply.pixCode) } catch (error) { logActivity('erro', 'Botão Copiar código Pix falhou — enviei o código em texto', error.message, { who: jid.split('@')[0] }); await sock.sendMessage(jid, { text: reply.pixCode }) }
              } else await sock.sendMessage(jid, { text: reply })
            }
          } catch (error) { console.error('WhatsApp (mensagem recebida):', error.message) }
        })
        queues.set(jid, turn)
        turn.then(() => { if (queues.get(jid) === turn) queues.delete(jid) })
      }
    })
    sock.ev.on('connection.update', async ({ connection: status, lastDisconnect, qr }) => {
      if (qr) { connection.qr = await QRCode.toDataURL(qr, { margin: 1, width: 280 }); connection.status = 'qr' }
      if (status === 'open') { logActivity('conexao', 'WhatsApp conectado'); connection.status = 'connected'; connection.qr = null; connection.since = Date.now(); connection.number = socket.user?.id?.split(':')[0]?.split('@')[0] || null; campaigns.onConnected() }
      if (status === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode
        logActivity('conexao', 'WhatsApp desconectou', `Código ${code ?? 'desconhecido'}${code === DisconnectReason.loggedOut ? ' — o número foi desconectado pelo celular' : ' — o sistema tenta reconectar sozinho'}`)
        connection.qr = null
        connection.number = null
        socket = null
        starting = false
        if (code === DisconnectReason.loggedOut) { connection.status = 'disconnected'; await clearSession() }
        else if (!manualStop) { connection.status = 'connecting'; setTimeout(connect, 3000) }
        else connection.status = 'disconnected'
      }
    })
  } catch (error) {
    connection.status = 'disconnected'
    throw error
  } finally {
    starting = false
  }
}

async function clearSession() {
  const { rm } = await import('node:fs/promises')
  await rm(authDir, { recursive: true, force: true })
}

export async function logout() {
  manualStop = true
  try { await socket?.logout() } catch { /* sessão já encerrada */ }
  socket = null
  connection.status = 'disconnected'
  connection.qr = null
  await clearSession()
}

// Reinicia a conexão sem deslogar do WhatsApp: fecha o socket, apaga as chaves de sessão e mantém só o creds.json
// (o número continua o mesmo, sem QR Code), e reconecta. Resolve sessões corrompidas ou mensagens que não decifram.
export async function resetSession() {
  if (!existsSync(join(authDir, 'creds.json'))) throw new Error('Não há creds.json salvo — conecte o WhatsApp pelo QR Code primeiro.')
  manualStop = true
  try { socket?.end(undefined) } catch { /* já fechado */ }
  socket = null
  starting = false
  connection.status = 'disconnected'
  connection.qr = null
  await wait(1500)
  const { readdir, rm } = await import('node:fs/promises')
  const removed = []
  for (const name of await readdir(authDir)) if (name !== 'creds.json') { await rm(join(authDir, name), { recursive: true, force: true }); removed.push(name) }
  logActivity('conexao', 'Sessão do WhatsApp reiniciada', `Apagou ${removed.length} arquivos de chaves em ${authDir} e manteve o creds.json`)
  await connect()
}

// Só números do Brasil: 55 + DDD (11 a 99) + 8 ou 9 dígitos
export const isBrazilian = (digits) => /^55[1-9][1-9]9?\d{8}$/.test(String(digits || '').replace(/\D/g, ''))

async function resolveJid(to) {
  if (to.endsWith('@g.us')) return to
  const digits = to.split('@')[0].replace(/\D/g, '')
  // O sistema nunca manda mensagem para números de outros países
  if (!isBrazilian(digits)) throw new Error(`Número ${digits} não é do Brasil — o sistema só envia para números brasileiros`)
  const candidates = [digits]
  // Celulares do Brasil: tenta também com/sem o 9 extra depois do DDD
  if (/^55\d{2}9\d{8}$/.test(digits)) candidates.push(digits.slice(0, 4) + digits.slice(5))
  else if (/^55\d{2}[6-9]\d{7}$/.test(digits)) candidates.push(`${digits.slice(0, 4)}9${digits.slice(4)}`)
  const results = (await socket.onWhatsApp(...candidates.map((number) => `${number}@s.whatsapp.net`))) || []
  const found = results.find((item) => item.exists)
  if (!found) throw new Error(`Número ${digits} não encontrado no WhatsApp (confira se está certo)`)
  return found.jid
}

export async function groupFromLink(link) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  const code = String(link).trim().match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/)?.[1] || (/^[A-Za-z0-9]{10,}$/.test(String(link).trim()) ? String(link).trim() : null)
  if (!code) throw new Error('Link inválido. Use algo como https://chat.whatsapp.com/AbC123...')
  try {
    const info = await socket.groupGetInviteInfo(code)
    return { id: info.id.includes('@') ? info.id : `${info.id}@g.us`, name: info.subject, size: info.size }
  } catch {
    throw new Error('Não foi possível ler esse link. Ele pode ter sido revogado ou estar errado.')
  }
}

export async function getGroupMembers(groupJid) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  const meta = await socket.groupMetadata(groupJid)
  const me = [socket.user?.id, socket.user?.lid].filter(Boolean).map((id) => id.split('@')[0].split(':')[0])
  const members = meta.participants.map((participant) => {
    const pn = participant.phoneNumber || (participant.id.endsWith('@s.whatsapp.net') ? participant.id : '')
    return { id: participant.id, phone: pn.split('@')[0].split(':')[0], admin: participant.admin || null }
  })
  return { subject: meta.subject, me, members, announce: Boolean(meta.announce), joinApprovalMode: Boolean(meta.joinApprovalMode) }
}

// Todos os grupos que este número participa (para a Divulgação de grupos) — não depende da lista
// "Grupos monitorados" cadastrada na tela, lê direto do WhatsApp.
export async function getAllGroups() {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  const map = await socket.groupFetchAllParticipating()
  const me = [socket.user?.id, socket.user?.lid].filter(Boolean).map((id) => id.split('@')[0].split(':')[0])
  return Object.values(map).map((meta) => {
    const admin = meta.participants.some((participant) => me.includes(participant.id.split('@')[0].split(':')[0]) && participant.admin)
    return { identifier: meta.id, name: meta.subject, size: meta.participants.length, announce: Boolean(meta.announce), isAdmin: admin }
  })
}

// Manda uma mensagem no grupo (com marcação oculta opcional) — usado na Divulgação de grupos
export async function sendGroupMessage(groupJid, { text, image, video, mentions }) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  if (image) {
    const buffer = Buffer.from(image.replace(/^data:[^,]+,/, ''), 'base64')
    await socket.sendMessage(groupJid, { image: buffer, caption: text || undefined, mentions })
  } else if (video) {
    const buffer = Buffer.from(video.replace(/^data:[^,]+,/, ''), 'base64')
    await socket.sendMessage(groupJid, { video: buffer, mimetype: 'video/mp4', caption: text || undefined, mentions })
  } else {
    await socket.sendMessage(groupJid, { text, mentions })
  }
}

// Link de convite do grupo (para mandar a quem pagou e ainda não está no grupo)
export async function getInviteLink(groupJid) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  const code = await socket.groupInviteCode(groupJid)
  if (!code) throw new Error('Não consegui gerar o link de convite deste grupo.')
  return `https://chat.whatsapp.com/${code}`
}

// Quando o grupo exige aprovação para entrar: lista de quem está pedindo
export async function getPendingRequests(groupJid) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  const list = await socket.groupRequestParticipantsList(groupJid)
  return list.map((item) => ({ jid: item.jid, phone: String(item.jid || '').split('@')[0] }))
}

export async function approveJoinRequest(groupJid, participantJid) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  await socket.groupRequestParticipantsUpdate(groupJid, [participantJid], 'approve')
}

// Mensagem no grupo marcando pessoas (@) de verdade: o WhatsApp mostra o nome, não o número
export async function mentionInGroup(groupJid, text, mentionJids) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  await socket.sendMessage(groupJid, { text, mentions: mentionJids })
}

// true = só admins falam; false = todos falam
export async function setGroupAnnounce(groupJid, closed) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  await socket.groupSettingUpdate(groupJid, closed ? 'announcement' : 'not_announcement')
}

export async function setGroupAdmin(groupJid, participantId, promote) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  ownAdminCalls.push({ group: groupJid, id: String(participantId).split('@')[0].split(':')[0], action: promote ? 'promote' : 'demote', at: Date.now() })
  const results = await socket.groupParticipantsUpdate(groupJid, [participantId], promote ? 'promote' : 'demote')
  // O WhatsApp não dá erro quando recusa (ex.: 403/409): devolve o código por participante. Sem checar isso,
  // uma remoção de admin que não pegou parecia "feita" e o aviso era enviado de novo a cada verificação.
  const refused = (results || []).find((item) => item?.status && !String(item.status).startsWith('2'))
  if (refused) throw new Error(`O WhatsApp recusou a alteração de admin (código ${refused.status}).`)
}

// Mensagem com o botão "Copiar código Pix" (botão nativo do WhatsApp, igual ao das cobranças de bancos e lojas).
// O código vai no corpo da mensagem e o botão copia o código inteiro com um toque, sem o cliente precisar segurar e
// selecionar. É um recurso que o WhatsApp não documenta para contas comuns: por isso fica desligado até você testar.
export async function sendPixButton(to, code, label = 'Copiar código Pix') {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  const jid = await resolveJid(String(to))
  const content = {
    viewOnceMessage: {
      message: {
        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
        interactiveMessage: proto.Message.InteractiveMessage.create({
          body: proto.Message.InteractiveMessage.Body.create({ text: code }),
          nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
            buttons: [{ name: 'cta_copy', buttonParamsJson: JSON.stringify({ display_text: label, copy_code: code }) }],
          }),
        }),
      },
    },
  }
  const message = generateWAMessageFromContent(jid, content, { userJid: socket.user?.id })
  await socket.relayMessage(jid, message.message, {
    messageId: message.key.id,
    additionalNodes: [{ tag: 'biz', attrs: {}, content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }] }],
  })
  if (message.key?.id) { botSent.add(message.key.id); setTimeout(() => botSent.delete(message.key.id), 10 * 60_000) }
  logActivity('mensagens', `Pix com botão "Copiar código" enviado para +${jid.split('@')[0]}`, code, { who: jid.split('@')[0], by: 'sistema' })
  return jid
}

export async function sendToJid(jid, text) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  await socket.sendMessage(jid, { text })
}

export async function sendMessage({ to, text, image }) {
  if (connection.status !== 'connected' || !socket) throw new Error('WhatsApp não está conectado.')
  const jid = await resolveJid(String(to))
  if (image) {
    const buffer = Buffer.from(image.replace(/^data:[^,]+,/, ''), 'base64')
    await socket.sendMessage(jid, { image: buffer, caption: text || undefined })
  } else {
    await socket.sendMessage(jid, { text })
  }
}

// Envio em massa: o motor (campaigns.js) grava cada passo em disco e retoma de onde parou depois de uma queda.
// Se a conexão cair no meio do envio, espera o WhatsApp reconectar (até 2 min) em vez de marcar como falha.
const waitConnected = async (abort, ms = 120_000) => {
  const end = Date.now() + ms
  while (connection.status !== 'connected' && Date.now() < end && !abort()) await wait(1000)
}
const campaigns = createCampaignEngine({ send: (args) => sendMessage(args), isConnected: () => connection.status === 'connected', waitConnected, onLog: (title, detail) => logActivity('sistema', title, detail) })

export const getCampaign = campaigns.get
export const startCampaign = campaigns.start
export const cancelCampaign = campaigns.cancel
export const pauseCampaign = campaigns.pause
export const resumeCampaign = campaigns.resume
export const retryFailed = campaigns.retry
export const setCampaignAutoResume = campaigns.setAutoResume

// Servidor reiniciando (deploy, pm2, queda): deixa o envio em andamento terminar e grava a campanha como interrompida
process.on('exit', () => campaigns.shutdownSync())
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { campaigns.requestShutdown(); setTimeout(() => process.exit(0), campaigns.isSending() ? 1200 : 0) })
