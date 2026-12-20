import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import * as whatsapp from './whatsapp.js'

// Divulgação de grupos: manda uma mensagem em todos os grupos que o número do bot participa (não só os
// "Grupos monitorados" cadastrados na tela). Grupos na lista de ignorados nunca recebem nada daqui.

const file = 'data/broadcast.json'
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const base = (id) => String(id).split('@')[0].split(':')[0]

const defaults = { ignored: [], messageDelay: { min: 20, max: 45 } }
let data = (() => {
  try { const saved = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}; return { ...defaults, ...saved } } catch { return { ...defaults } }
})()
const save = () => { mkdirSync('data', { recursive: true }); writeFileSync(file, JSON.stringify(data, null, 2)) }

export const getIgnored = () => data.ignored
export function setIgnored(identifiers) {
  data = { ...data, ignored: (Array.isArray(identifiers) ? identifiers : []).filter((value) => typeof value === 'string' && value.endsWith('@g.us')) }
  save()
  return data.ignored
}

export const getMessageDelay = () => data.messageDelay
export function setMessageDelay({ min, max }) {
  const safeMin = Math.max(5, Number(min) || defaults.messageDelay.min)
  data = { ...data, messageDelay: { min: safeMin, max: Math.max(safeMin, Number(max) || defaults.messageDelay.max) } }
  save()
  return data.messageDelay
}

const api = whatsapp

// Lista de todos os grupos do bot, marcando quem está ignorado e quem está fechado sem o bot ser admin
// (esses últimos não recebem mensagem, porque o bot não consegue postar lá).
export async function listGroups(api2 = api) {
  const groups = await api2.getAllGroups()
  return groups
    .map((group) => ({ ...group, ignored: data.ignored.includes(group.identifier), blocked: group.announce && !group.isAdmin }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
}

const status = { running: false, cancelled: false, total: 0, sent: 0, skipped: 0, failed: 0, current: null, nextAt: null, log: [] }
export const getBroadcastStatus = () => ({ ...status, log: status.log.slice(-200) })
export function cancelBroadcast() { status.cancelled = true }

// `mentionMode`: 'none' (mensagem normal) | 'all' (marca todo mundo, oculto) | 'noAdmins' (marca todos menos os admins)
async function buildMentions(identifier, mentionMode, me, api2) {
  if (mentionMode === 'none') return undefined
  const info = await api2.getGroupMembers(identifier)
  return info.members.filter((member) => !me.includes(base(member.id)) && (mentionMode === 'all' || !member.admin)).map((member) => member.id)
}

export function startBroadcast({ text, image, video, mentionMode = 'none', groups, delay }, api2 = api) {
  if (status.running) throw new Error('Já existe uma divulgação em andamento.')
  if (!text?.trim() && !image && !video) throw new Error('Escreva uma mensagem ou anexe uma imagem ou vídeo.')
  if (image && video) throw new Error('Anexe apenas uma mídia por divulgação.')
  if (video && !/^data:video\/mp4;base64,/i.test(video)) throw new Error('O vídeo precisa estar no formato MP4.')
  const messageDelay = delay || data.messageDelay
  Object.assign(status, { running: true, cancelled: false, total: groups.length, sent: 0, skipped: 0, failed: 0, current: null, nextAt: null, log: [] })
  ;(async () => {
    try {
      const me = [api2.getConnection?.().number].filter(Boolean)
      for (let index = 0; index < groups.length; index++) {
        if (status.cancelled) break
        const group = groups[index]
        status.current = group.name
        try {
          if (group.announce && !group.isAdmin) {
            status.skipped++
            status.log.push({ at: Date.now(), group: group.name, action: 'skipped', error: 'Grupo fechado e o bot não é admin — não consegui postar.' })
          } else {
            const mentions = await buildMentions(group.identifier, mentionMode, me, api2)
            await api2.sendGroupMessage(group.identifier, { text, image, video, mentions })
            status.sent++
            status.log.push({ at: Date.now(), group: group.name, action: 'sent', mentioned: mentions?.length || 0 })
          }
        } catch (error) {
          status.failed++
          status.log.push({ at: Date.now(), group: group.name, action: 'error', error: error.message })
        }
        if (index < groups.length - 1 && !status.cancelled) {
          const ms = (messageDelay.min + Math.random() * (messageDelay.max - messageDelay.min)) * 1000
          status.nextAt = Date.now() + ms
          const end = status.nextAt
          while (Date.now() < end && !status.cancelled) await wait(500)
        }
      }
    } catch (error) {
      status.log.push({ at: Date.now(), action: 'error', error: error.message })
    }
    Object.assign(status, { running: false, current: null, nextAt: null })
  })()
  return getBroadcastStatus()
}
