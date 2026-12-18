// Envio em massa com persistência e retomada. Cada campanha vive em data/campaigns/<id>.*:
//   .meta.json        estado da campanha (pending/running/paused/interrupted/completed/failed/cancelled), pequeno
//   .recipients.json  lista de destinatários e textos, gravada uma vez
//   .img              imagem anexada (data URL), se houver
//   .journal          diário: uma linha JSON por passo ({i, s, at, e}), gravada e sincronizada com o disco (fsync)
// O status de cada destinatário é o da última linha dele no diário, então a posição do envio sobrevive a queda do
// processo, reinício do servidor e queda de energia. Antes de enviar grava-se "sending"; se o processo cair com
// "sending" pendente, a mensagem pode ou não ter saído: vira "uncertain" e NÃO é reenviada sozinha (evita duplicar).
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

const dir = 'data/campaigns'
const keepCampaigns = 20
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const file = (id, ext) => join(dir, `${id}.${ext}`)
const keyOf = (to) => String(to).split('@')[0].replace(/\D/g, '') || String(to)
const resumableStates = ['interrupted', 'paused', 'failed']
const connectionError = /conectado|connection|closed|stream/i

function writeDurable(path, content) {
  mkdirSync(dir, { recursive: true })
  const tmp = `${path}.tmp`
  const fd = openSync(tmp, 'w')
  try { writeSync(fd, content); fsyncSync(fd) } finally { closeSync(fd) }
  renameSync(tmp, path)
}

function appendDurable(path, line) {
  mkdirSync(dir, { recursive: true })
  const fd = openSync(path, 'a')
  try { writeSync(fd, line); fsyncSync(fd) } finally { closeSync(fd) }
}

const saveMeta = (meta) => writeDurable(file(meta.id, 'meta.json'), JSON.stringify({ ...meta, updatedAt: Date.now() }, null, 2))

function readJournal(id, total) {
  const status = Array(total).fill('pending')
  const at = Array(total).fill(null)
  const error = Array(total).fill(null)
  if (existsSync(file(id, 'journal'))) {
    for (const line of readFileSync(file(id, 'journal'), 'utf8').split('\n')) {
      if (!line) continue
      try {
        const entry = JSON.parse(line)
        if (entry.i >= 0 && entry.i < total) { status[entry.i] = entry.s; at[entry.i] = entry.at; error[entry.i] = entry.e || null }
      } catch { /* última linha cortada por queda de energia: ignora */ }
    }
  }
  return { status, at, error }
}

function loadCampaign(id) {
  const meta = JSON.parse(readFileSync(file(id, 'meta.json'), 'utf8'))
  const recipients = JSON.parse(readFileSync(file(id, 'recipients.json'), 'utf8'))
  const image = existsSync(file(id, 'img')) ? readFileSync(file(id, 'img'), 'utf8') : null
  const campaign = { meta, recipients, image, ...readJournal(id, recipients.length) }
  campaign.sentKeys = new Set(recipients.filter((_, index) => campaign.status[index] === 'sent').map((item) => keyOf(item.to)))
  return campaign
}

const listMetas = () => {
  if (!existsSync(dir)) return []
  const metas = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.meta.json')) continue
    try { metas.push(JSON.parse(readFileSync(join(dir, name), 'utf8'))) } catch { /* meta ilegível: ignora */ }
  }
  return metas.sort((a, b) => a.createdAt - b.createdAt)
}

const removeCampaign = (id) => { for (const ext of ['meta.json', 'recipients.json', 'img', 'journal']) rmSync(file(id, ext), { force: true }) }

function readSettings() {
  try { return { autoResume: true, ...JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')) } } catch { return { autoResume: true } }
}

export function createCampaignEngine({ send, isConnected, waitConnected, onLog = () => {} }) {
  let active = null
  let running = false
  let inFlight = false
  let stop = null // 'pause' | 'cancel' | 'shutdown' | 'disconnect'
  let current = null
  let nextAt = null
  let log = []
  let settings = readSettings()

  const record = (campaign, index, state, error) => {
    const at = Date.now()
    appendDurable(file(campaign.meta.id, 'journal'), `${JSON.stringify({ i: index, s: state, at, ...(error && { e: error }) })}\n`)
    campaign.status[index] = state
    campaign.at[index] = at
    campaign.error[index] = error || null
    if (state === 'sent') campaign.sentKeys.add(keyOf(campaign.recipients[index].to))
    if (['sent', 'failed', 'uncertain', 'skipped'].includes(state)) {
      const { to, name } = campaign.recipients[index]
      log.push({ at, to, name, ok: state === 'sent', state, error: error || undefined })
      log = log.slice(-200)
    }
  }

  // Quem ficou "enviando" quando o processo caiu: não dá para saber se saiu. Marca como incerto (não reenvia sozinho).
  const settleSending = (campaign) => {
    campaign.status.forEach((state, index) => { if (state === 'sending') record(campaign, index, 'uncertain', 'O processo caiu durante este envio — não sei se a mensagem saiu.') })
  }

  const rebuildLog = (campaign) => {
    const entries = []
    campaign.status.forEach((state, index) => {
      if (['sent', 'failed', 'uncertain', 'skipped'].includes(state)) entries.push({ at: campaign.at[index] || 0, to: campaign.recipients[index].to, name: campaign.recipients[index].name, ok: state === 'sent', state, error: campaign.error[index] || undefined })
    })
    log = entries.sort((a, b) => a.at - b.at).slice(-200)
  }

  const counts = (campaign) => {
    const count = (state) => campaign.status.filter((item) => item === state).length
    const total = campaign.recipients.length
    const pending = count('pending') + count('sending')
    return { total, sent: count('sent'), failed: count('failed'), skipped: count('skipped'), uncertain: count('uncertain'), pending, done: total - pending }
  }

  const resumePoint = (campaign) => {
    const index = campaign.status.findIndex((state) => state === 'pending')
    return index < 0 ? null : { index: index + 1, name: campaign.recipients[index].name || null, to: campaign.recipients[index].to }
  }

  // Ao subir: o que estava "running" caiu no meio — vira "interrupted" e pode ser retomado. Também carrega a última campanha.
  const boot = () => {
    const metas = listMetas()
    for (const meta of metas) {
      if (meta.state !== 'running' && meta.state !== 'pending') continue
      try {
        const campaign = loadCampaign(meta.id)
        settleSending(campaign)
        campaign.meta.state = 'interrupted'
        campaign.meta.interruptReason = 'O servidor reiniciou ou caiu durante o envio.'
        saveMeta(campaign.meta)
        onLog('Envio em massa interrompido', `A campanha ${meta.id} estava em andamento quando o servidor caiu e foi marcada como interrompida.`)
      } catch (error) { console.error('Campanha:', error.message) }
    }
    const last = metas.at(-1)
    if (last) {
      try { active = loadCampaign(last.id); rebuildLog(active) } catch (error) { console.error('Campanha:', error.message) }
    }
  }
  boot()

  const get = () => {
    if (!active) return { id: null, state: 'idle', running: false, cancelled: false, resumable: false, total: 0, sent: 0, failed: 0, skipped: 0, uncertain: 0, pending: 0, done: 0, percent: 0, current: null, nextAt: null, lastSent: null, lastActivityAt: null, resumeFrom: null, autoResume: settings.autoResume, log: [] }
    const { meta } = active
    const summary = counts(active)
    let lastSent = null
    active.status.forEach((state, index) => { if (state === 'sent' && (!lastSent || active.at[index] >= lastSent.at)) lastSent = { at: active.at[index], name: active.recipients[index].name || null, to: active.recipients[index].to } })
    const lastActivityAt = Math.max(meta.updatedAt || 0, ...active.at.filter(Boolean))
    const resumable = !running && resumableStates.includes(meta.state) && summary.pending > 0
    return {
      id: meta.id, state: meta.state, running, cancelled: meta.state === 'cancelled', resumable, interruptReason: meta.interruptReason || null,
      ...summary, percent: summary.total ? Math.round((summary.done / summary.total) * 100) : 0,
      current, nextAt, lastSent, lastActivityAt: lastActivityAt || null, startedAt: meta.startedAt || null, finishedAt: meta.finishedAt || null,
      resumeFrom: resumable ? resumePoint(active) : null, autoResume: settings.autoResume, log: log.slice(-200),
    }
  }

  async function loop(campaign) {
    const { minSeconds, maxSeconds } = campaign.meta
    for (let index = 0; index < campaign.recipients.length; index++) {
      if (stop) break
      if (campaign.status[index] !== 'pending') continue
      const { to, name, text } = campaign.recipients[index]
      current = name || to
      // Idempotência: o mesmo número não recebe duas vezes na mesma campanha
      if (campaign.sentKeys.has(keyOf(to))) { record(campaign, index, 'skipped', 'Este número já recebeu nesta campanha.'); continue }
      if (!isConnected()) {
        current = `${name || to} (aguardando reconexão…)`
        await waitConnected(() => Boolean(stop))
        if (stop) break
        if (!isConnected()) { stop = 'disconnect'; break }
      }
      record(campaign, index, 'sending') // grava ANTES de enviar
      inFlight = true
      try {
        try { await send({ to, text, image: campaign.image || undefined }) } catch (error) {
          // Tempo esgotado: a mensagem pode ter saído — não tenta de novo
          if (/timed out/i.test(error.message)) throw Object.assign(error, { uncertain: true })
          if (!connectionError.test(error.message)) throw error
          current = `${name || to} (aguardando reconexão…)`
          await waitConnected(() => Boolean(stop))
          if (!isConnected()) throw error
          await send({ to, text, image: campaign.image || undefined })
        }
        record(campaign, index, 'sent')
      } catch (error) {
        record(campaign, index, error.uncertain ? 'uncertain' : 'failed', error.uncertain ? 'Tempo esgotado ao enviar — não sei se a mensagem saiu.' : error.message)
      } finally { inFlight = false }
      if (!stop && campaign.status.includes('pending')) {
        const delay = Math.round((minSeconds + Math.random() * (maxSeconds - minSeconds)) * 1000)
        nextAt = Date.now() + delay
        while (Date.now() < nextAt && !stop) await wait(500)
        nextAt = null
      }
    }
  }

  function run() {
    const campaign = active
    running = true
    stop = null
    campaign.meta.state = 'running'
    campaign.meta.startedAt = campaign.meta.startedAt || Date.now()
    campaign.meta.interruptReason = null
    campaign.meta.finishedAt = null
    saveMeta(campaign.meta)
    ;(async () => {
      let fatal = null
      try { await loop(campaign) } catch (error) { fatal = error; console.error('Envio em massa:', error.message) }
      const summary = counts(campaign)
      let state
      if (fatal) { state = 'failed'; campaign.meta.interruptReason = fatal.message }
      else if (stop === 'pause') state = 'paused'
      else if (stop === 'cancel') state = 'cancelled'
      else if (stop === 'shutdown') { state = 'interrupted'; campaign.meta.interruptReason = 'O servidor foi reiniciado.' }
      else if (stop === 'disconnect') { state = 'interrupted'; campaign.meta.interruptReason = 'O WhatsApp ficou desconectado por mais de 2 minutos.' }
      else state = summary.sent === 0 && summary.failed + summary.uncertain > 0 ? 'failed' : 'completed'
      campaign.meta.state = state
      if (['completed', 'failed', 'cancelled'].includes(state)) campaign.meta.finishedAt = Date.now()
      try { saveMeta(campaign.meta) } catch (error) { console.error('Campanha:', error.message) }
      running = false
      current = null
      nextAt = null
      stop = null
      const label = { completed: 'concluído', failed: 'falhou', cancelled: 'cancelado', paused: 'pausado', interrupted: 'interrompido' }[state]
      onLog(`Envio em massa ${label}`, `${summary.sent} enviadas, ${summary.failed} falhas, ${summary.uncertain} incertas, ${summary.pending} pendentes de ${summary.total}.`)
    })()
  }

  const prune = () => {
    const finished = listMetas().filter((meta) => ['completed', 'failed', 'cancelled'].includes(meta.state))
    for (const meta of finished.slice(0, Math.max(0, finished.length - keepCampaigns))) removeCampaign(meta.id)
  }

  function start({ recipients, image, minSeconds, maxSeconds }) {
    if (running) throw new Error('Já existe um envio em andamento.')
    if (active && resumableStates.includes(active.meta.state) && counts(active).pending > 0) throw new Error('Há um envio interrompido ou pausado: retome ou cancele antes de iniciar outro.')
    if (!isConnected()) throw new Error('WhatsApp não está conectado.')
    if (!Array.isArray(recipients) || !recipients.length) throw new Error('Nenhum destinatário.')
    const min = Math.max(1, Number(minSeconds) || 30)
    const max = Math.max(min, Number(maxSeconds) || min)
    const id = `c${Date.now().toString(36)}${randomBytes(3).toString('hex')}`
    const clean = recipients.map(({ to, name, text }) => ({ to: String(to), name: name || null, text: text ?? '' }))
    writeDurable(file(id, 'recipients.json'), JSON.stringify(clean))
    if (image) writeDurable(file(id, 'img'), image)
    writeDurable(file(id, 'journal'), '')
    saveMeta({ id, createdAt: Date.now(), state: 'pending', total: clean.length, minSeconds: min, maxSeconds: max, hasImage: Boolean(image), startedAt: null, finishedAt: null, interruptReason: null })
    active = loadCampaign(id)
    log = []
    prune()
    run()
    return get()
  }

  function resume() {
    if (running) throw new Error('Já existe um envio em andamento.')
    if (!active || !resumableStates.includes(active.meta.state) || !counts(active).pending) throw new Error('Não há envio para retomar.')
    if (!isConnected()) throw new Error('WhatsApp não está conectado.')
    settleSending(active)
    onLog('Envio em massa retomado', `Continua do destinatário ${resumePoint(active)?.index} de ${active.recipients.length}.`)
    run()
    return get()
  }

  function pause() { if (running) stop = 'pause'; return get() }

  function cancel() {
    if (running) stop = 'cancel'
    else if (active && resumableStates.includes(active.meta.state)) { active.meta.state = 'cancelled'; active.meta.finishedAt = Date.now(); saveMeta(active.meta) }
    return get()
  }

  function retry({ includeUncertain = false } = {}) {
    if (!active) throw new Error('Não há falhas para reenviar.')
    const wanted = includeUncertain ? ['failed', 'uncertain'] : ['failed']
    const again = active.recipients.filter((_, index) => wanted.includes(active.status[index]))
    if (!again.length) throw new Error('Não há falhas para reenviar.')
    return start({ recipients: again, image: active.image, minSeconds: active.meta.minSeconds, maxSeconds: active.meta.maxSeconds })
  }

  function setAutoResume(value) {
    settings = { ...settings, autoResume: Boolean(value) }
    writeDurable(join(dir, 'settings.json'), JSON.stringify(settings))
    return get()
  }

  // Chamado quando o WhatsApp conecta: se há campanha interrompida e a retomada automática está ligada, continua
  function onConnected() {
    if (!settings.autoResume) return
    setTimeout(() => {
      if (running || !settings.autoResume || !isConnected() || active?.meta.state !== 'interrupted') return
      try { resume() } catch (error) { console.error('Retomada do envio em massa:', error.message) }
    }, 15_000)
  }

  // Saída do processo (síncrona): marca como interrompida. Um envio em andamento fica "sending" no diário.
  function shutdownSync() {
    if (!running || !active) return
    stop = 'shutdown'
    try { active.meta.state = 'interrupted'; active.meta.interruptReason = 'O servidor foi reiniciado.'; saveMeta(active.meta) } catch { /* sem disco */ }
  }

  return { get, start, resume, pause, cancel, retry, setAutoResume, onConnected, shutdownSync, requestShutdown: () => { if (running) stop = 'shutdown' }, isSending: () => inFlight }
}
