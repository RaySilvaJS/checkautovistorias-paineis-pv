import 'dotenv/config'
import { captureConsole, countActivity, getActivity, logActivity } from './activity.js'
import express from 'express'
import cors from 'cors'
import { cancelCampaign, pauseCampaign, resumeCampaign, retryFailed, setCampaignAutoResume, connect, pushNameOf, getSavedContacts, getAdminEvents, getCampaign, getConnection, getGroupMembers, groupFromLink, isBrazilian, sendPixButton, logout, onGroupMessage, onIncomingMessage, onManualMessage, resetSession, sendMessage, sendToJid, startCampaign } from './whatsapp.js'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { auditGroups, daysLeft, findClientByPhone, getAdminStatus, getFullState, getPlans, getProtectedNumbers, getSnapshot, isKept, liveClients, recordRenewal, runSync, setEnabled, setProtectedNumbers, setSnapshot, startScheduler } from './adminSync.js'
import { getBotConfig, setBotConfig } from './botConfig.js'
import { cancelTrial, getContracts, getTrials, handleNewPayment, startTrial, recordGroupMessage, requestContractsRun, runContracts, runMissingCheck, setContractsConfig, startContractsScheduler } from './contracts.js'
import { isCancel, matchesAny, norm, parseMonths, pickPlan, planList, render, sameHint, wantsRenewal } from './pixBot.js'
import { cancelBroadcast, getBroadcastStatus, getIgnored, getMessageDelay, listGroups, setIgnored, setMessageDelay, startBroadcast } from './broadcast.js'
import { exec, spawn } from 'node:child_process'
import path from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { payPageHtml } from './payPage.js'
import QRCode from 'qrcode'
import { fileURLToPath, pathToFileURL } from 'node:url'

captureConsole()
const app = express()
const port = Number(process.env.PORT || 7002)
const lofypayBase = 'https://app.lofypay.com/api/v1'
const paymentsFile = 'data/payments.json'
const payments = new Map(existsSync(paymentsFile) ? JSON.parse(readFileSync(paymentsFile, 'utf8')).map((payment) => [payment.idTransaction, payment]) : [])
const savePayments = () => { mkdirSync('data', { recursive: true }); writeFileSync(paymentsFile, JSON.stringify([...payments.values()], null, 2)) }
const cashoutsFile = 'data/cashouts.json'
let cashouts = existsSync(cashoutsFile) ? JSON.parse(readFileSync(cashoutsFile, 'utf8')) : []
const saveCashouts = () => { mkdirSync('data', { recursive: true }); writeFileSync(cashoutsFile, JSON.stringify(cashouts.slice(0, 300), null, 2)) }
const chaveTypes = ['CPF', 'CNPJ', 'EMAIL', 'TELEFONE', 'EVP']
const paidStatuses = (process.env.LOFYPAY_PAID_STATUSES || '').split(',').map((status) => status.trim().toUpperCase()).filter(Boolean)
const isPaid = (status) => {
  const value = String(status || '').toUpperCase()
  if (paidStatuses.length) return paidStatuses.includes(value)
  return /PAID|APPROV|COMPLET|CONFIRM|SUCCESS|PAGO|APROVAD|CONCLU/.test(value) && !/WAIT|PEND|AGUARD/.test(value)
}
const brl = (value) => `R$ ${value.toFixed(2).replace('.', ',')}`
const envAmounts = process.env.PIX_ALLOWED_AMOUNTS ? process.env.PIX_ALLOWED_AMOUNTS.split(',').map(Number).filter((amount) => Number.isFinite(amount) && amount > 0) : null
// Sem PIX_ALLOWED_AMOUNTS no .env, valem os preços dos planos cadastrados na tela
const allowedAmounts = () => envAmounts || getPlans().map((plan) => plan.value)

app.use(cors())
app.use(express.json({ limit: '15mb' }))

function requireSecret() {
  if (!process.env.LOFYPAY_SECRET) {
    const error = new Error('LOFYPAY_SECRET não configurada no ambiente do servidor.')
    error.status = 500
    throw error
  }
  return process.env.LOFYPAY_SECRET
}

async function lofypayRequest(path, options = {}) {
  const response = await fetch(`${lofypayBase}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${requireSecret()}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || data.message || `LofyPay respondeu HTTP ${response.status}`)
  return data
}

// Página de pagamento própria (/pay/<token>): é o link que o cliente recebe no WhatsApp, em vez do código
// copia-e-cola cru (que o WhatsApp pode transformar em link quebrado). O endereço público vem de PUBLIC_URL;
// se não estiver definido, usa o domínio da URL do webhook.
const publicUrl = () => (process.env.PUBLIC_URL || (process.env.LOFYPAY_WEBHOOK_URL ? new URL(process.env.LOFYPAY_WEBHOOK_URL).origin : '')).replace(/\/+$/, '')
const newPayToken = () => `pv_${randomBytes(4).toString('hex')}_${randomBytes(6).toString('hex')}`
const checkoutUrlFor = (token) => (publicUrl() ? `${publicUrl()}/pay/${token}` : null)
const paymentByToken = (token) => [...payments.values()].find((payment) => payment.token === token)

async function createPix(amount, client, externalReference, extra = {}) {
  const data = await lofypayRequest('/gateway', {
    method: 'POST',
    body: JSON.stringify({ amount, method: 'pix', external_reference: externalReference, notification_url: process.env.LOFYPAY_WEBHOOK_URL || undefined, expiration: 86400, client }),
  })
  if (!data.idTransaction || !data.paymentCode || !['success', 'OK'].includes(data.status)) throw new Error(data.message || 'A LofyPay não confirmou a criação do Pix.')
  const token = newPayToken()
  const checkoutUrl = checkoutUrlFor(token)
  payments.set(data.idTransaction, { ...data, amount, client, ...extra, token, createdAt: Date.now(), status: 'WAITING_FOR_APPROVAL' })
  savePayments()
  logActivity('pagamentos', `Pix gerado: ${brl(amount)}`, `${client?.name || 'cliente'}${extra.plan ? ` · plano ${extra.plan}` : ''} · ${data.idTransaction}`, { who: String(extra.phone || client?.phone || '').replace(/\D/g, '') })
  return { ...data, amount, checkoutUrl }
}

// Saque (cashout): manda o saldo disponível pra uma chave Pix. Endpoint novo é /api/v1/cashout — o antigo
// /api/c1/cashout continua valendo como alias, mas aqui já usamos o novo. A api-key vai no header (mesmo
// jeito que o Pix de entrada já usa), sem precisar repetir no corpo.
async function createCashout({ amount, name, cpf, keypix, tipoChave }, idempotencyKey) {
  return lofypayRequest('/cashout', {
    method: 'POST',
    ...(idempotencyKey && { headers: { 'Idempotency-Key': String(idempotencyKey).slice(0, 100) } }),
    body: JSON.stringify({ amount, name, cpf, keypix, tipo_chave: tipoChave }),
  })
}

// Marca o Pix como pago e aplica tudo que isso implica: renova no servidor, cuida do grupo (promove quem já
// está lá, convida quem não está) e avisa o cliente no WhatsApp. Usado tanto pela confirmação automática
// (LofyPay) quanto pelo botão manual ("Marcar como pago"), para os dois caminhos terem o mesmo resultado.
async function applyPaidPayment(idTransaction, { manual = false } = {}) {
  const payment = payments.get(idTransaction)
  if (!payment || payment.paidAt) return payment
  const next = { ...payment, paidAt: Date.now(), manual, status: manual ? (payment.status || 'CONFIRMADO_MANUAL') : payment.status }
  console.log(`Pix confirmado${manual ? ' manualmente' : ''}: ${brl(payment.amount)} — ${payment.client?.name} (${idTransaction})`)
  if (payment.phone && !isKept(payment.phone)) {
    try {
      recordRenewal({ phone: payment.phone, name: payment.client?.name, plan: payment.plan, months: payment.months })
      handleNewPayment({ phone: payment.phone, name: payment.client?.name, plan: payment.plan })
      requestContractsRun()
    } catch (error) { console.error('Renovação:', error.message) }
  }
  if (payment.jid && !isKept(payment.phone || payment.jid)) sendToJid(payment.jid, `✅ Pagamento de *${brl(payment.amount)}* confirmado! Obrigado, ${payment.client?.name}. Seu acesso será renovado.`).catch((error) => console.error('WhatsApp:', error.message))
  payments.set(idTransaction, next)
  savePayments()
  return next
}

// Consulta o status na LofyPay; ao confirmar, aplica o pagamento
async function refreshPayment(idTransaction) {
  const data = await lofypayRequest('/status', { method: 'POST', body: JSON.stringify({ idtransaction: idTransaction }) })
  const payment = payments.get(idTransaction)
  if (!payment) return data.status
  if (isPaid(data.status) && !payment.paidAt) {
    await applyPaidPayment(idTransaction)
  } else if (data.status !== payment.status) {
    console.log(`Pix ${idTransaction}: status ${data.status}`)
    payments.set(idTransaction, { ...payment, status: data.status })
    savePayments()
  }
  return data.status
}

setInterval(async () => {
  if (!process.env.LOFYPAY_SECRET) return
  for (const payment of [...payments.values()]) {
    if (payment.paidAt || Date.now() - payment.createdAt > 26 * 3600_000) continue
    try { await refreshPayment(payment.idTransaction) } catch (error) { console.error('Status do Pix:', error.message) }
  }
}, 20_000)

app.get('/api/health', (_request, response) => response.json({ ok: true, provider: 'lofypay' }))

function amountFromMessage(message) {
  const normalized = String(message || '').toLowerCase().replace(',', '.')
  const match = normalized.match(/(?:pix|gerar|pagar|pagamento|valor)[^0-9]{0,12}(\d+(?:\.\d{1,2})?)/i) || normalized.match(/(\d+(?:\.\d{1,2})?)[^a-z0-9]{0,12}pix/i)
  if (!match) return null
  const amount = Number(match[1])
  return allowedAmounts().find((allowed) => Math.abs(allowed - amount) < 0.001) || null
}

app.post('/api/bot/message', async (request, response) => {
  try {
    const { message, client } = request.body
    const amount = amountFromMessage(message)
    if (!amount) {
      return response.json({ handled: false, reply: `Posso gerar Pix nos valores ${allowedAmounts().map((value) => brl(value)).join(' ou ')}. Envie, por exemplo: Pix ${allowedAmounts()[0]}.` })
    }
    if (!client?.name) return response.status(400).json({ error: 'Informe o nome do cliente.' })
    const data = await createPix(amount, client, `WHATSAPP-${client.phone || Date.now()}`, { phone: String(client.phone || '').replace(/\D/g, '') || null, plan: getPlans().find((plan) => plan.value === amount)?.name || null })
    return response.status(201).json({ handled: true, idTransaction: data.idTransaction, amount: data.amount, paymentCode: data.paymentCode, checkoutUrl: data.checkoutUrl || null, reply: `Olá, ${client.name}! Seu Pix de ${brl(data.amount)} foi gerado.\n\n${data.checkoutUrl ? `Abra o link para pagar:\n${data.checkoutUrl}` : `Copia e cola:\n${data.paymentCode}`}\n\nApós o pagamento, aguarde a confirmação automática.` })
  } catch (error) {
    return response.status(error.status || 502).json({ error: error.message })
  }
})

app.post('/api/payments', async (request, response) => {
  try {
    const { amount, client, externalReference, plan } = request.body
    if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) return response.status(400).json({ error: 'Informe um valor válido.' })
    const phoneDigits = String(client?.phone || '').replace(/\D/g, '')
    if (!client?.name && phoneDigits.length < 10) return response.status(400).json({ error: 'Informe o número do cliente (com DDD).' })
    if (!client?.name) client.name = 'Cliente'

    const data = await createPix(Number(amount), client, externalReference || `CLIENTE-${Date.now()}`, { phone: String(client.phone || '').replace(/\D/g, '') || null, plan: plan || getPlans().find((item) => item.value === Number(amount))?.name || null })

    const qr = await QRCode.toDataURL(data.paymentCode, { margin: 1, width: 320 }).catch(() => null)
    return response.status(201).json({ idTransaction: data.idTransaction, amount: data.amount, paymentCode: data.paymentCode, qr, paymentCodeBase64: data.paymentCodeBase64 || null, checkoutUrl: data.checkoutUrl || null, status: 'WAITING_FOR_APPROVAL' })
  } catch (error) {
    return response.status(error.status || 502).json({ error: error.message })
  }
})

// A LofyPay não tem endpoint de saldo na API (só mostra no painel deles, em Financeiro) — isso aqui é uma
// ESTIMATIVA calculada com o que passou pelo nosso sistema: soma os Pix confirmados e subtrai os saques já
// aceitos. Não inclui taxas da LofyPay, prazo de liquidação nem nada que tenha acontecido fora daqui.
const estimateBalance = () => {
  const received = [...payments.values()].filter((payment) => payment.paidAt).reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0)
  const withdrawn = cashouts.filter((item) => item.ok).reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
  const round = (value) => Math.round(value * 100) / 100
  return { received: round(received), withdrawn: round(withdrawn), estimated: round(received - withdrawn) }
}
// Recebido no mês: soma dos Pix confirmados (pelo LofyPay ou marcados como pagos), direto dos pagamentos do servidor.
// Antes a tela somava só os comprovantes guardados no navegador de quem aplicou o pagamento — em outro navegador dava R$ 0,00.
app.get('/api/payments/received', (request, response) => {
  const monthKey = (time) => { const date = new Date(time); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}` }
  const paid = [...payments.values()].filter((payment) => payment.paidAt)
  const month = /^\d{4}-\d{2}$/.test(String(request.query.month || '')) ? String(request.query.month) : monthKey(Date.now())
  const items = paid.filter((payment) => monthKey(payment.paidAt) === month).sort((a, b) => b.paidAt - a.paidAt).map((payment) => ({ id: payment.idTransaction, name: payment.client?.name || 'Cliente', phone: payment.phone || payment.client?.phone || '', plan: payment.plan || '', months: payment.months || 1, amount: Number(payment.amount) || 0, paidAt: payment.paidAt, manual: Boolean(payment.manual) }))
  const available = [...new Set([monthKey(Date.now()), ...paid.map((payment) => monthKey(payment.paidAt))])].sort().reverse()
  const round = (value) => Math.round(value * 100) / 100
  const confirmedTotal = round(items.reduce((sum, item) => sum + item.amount, 0))
  response.json({ month, available, count: items.length, total: confirmedTotal, confirmed: { count: items.length, total: confirmedTotal }, items })
})
app.get('/api/balance', (_request, response) => response.json(estimateBalance()))

app.get('/api/cashout', (_request, response) => response.json(cashouts.slice(0, 100)))
app.post('/api/cashout', async (request, response) => {
  const { amount, name, cpf, keypix, tipoChave, idempotencyKey } = request.body
  if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) return response.status(400).json({ error: 'Informe um valor de saque válido.' })
  if (!name?.trim()) return response.status(400).json({ error: 'Informe o nome do favorecido.' })
  if (!cpf?.trim()) return response.status(400).json({ error: 'Informe o CPF ou CNPJ do favorecido.' })
  if (!keypix?.trim()) return response.status(400).json({ error: 'Informe a chave Pix de destino.' })
  if (!chaveTypes.includes(String(tipoChave || '').toUpperCase())) return response.status(400).json({ error: `Tipo de chave inválido. Use um de: ${chaveTypes.join(', ')}.` })
  const record = { at: Date.now(), amount: Number(amount), name: name.trim(), cpf: cpf.trim(), keypix: keypix.trim(), tipoChave: tipoChave.toUpperCase() }
  try {
    const data = await createCashout({ ...record, idempotencyKey }, idempotencyKey)
    Object.assign(record, data, { ok: true })
    console.log(`Saque ${brl(record.amount)} solicitado para ${record.name} (${record.keypix}) — ${data.status || data.code}`)
    cashouts = [record, ...cashouts]
    saveCashouts()
    return response.status(201).json(record)
  } catch (error) {
    Object.assign(record, { ok: false, error: error.message })
    cashouts = [record, ...cashouts]
    saveCashouts()
    console.error('Saque:', error.message)
    return response.status(error.status || 502).json({ error: error.message })
  }
})

// Pagamentos confirmados que a tela ainda não aplicou (renovação do vencimento)
app.get('/api/payments/confirmed', (_request, response) => response.json([...payments.values()].filter((payment) => payment.paidAt && !payment.applied).map((payment) => ({ idTransaction: payment.idTransaction, amount: payment.amount, name: payment.client?.name, phone: payment.phone || null, plan: payment.plan || null, months: payment.months || 1, paidAt: payment.paidAt }))))

// Pedidos de renovação ainda sem pagamento confirmado (ex.: cliente pediu "renovar" e o Pix ficou pendente).
// Serve para o admin marcar manualmente como pago quando o cliente pagar por fora e a confirmação automática falhar.
app.get('/api/payments/pending', (_request, response) => {
  const list = [...payments.values()].filter((payment) => !payment.paidAt && !payment.dismissed).sort((a, b) => b.createdAt - a.createdAt)
  response.json(list.map((payment) => ({ idTransaction: payment.idTransaction, name: payment.client?.name || null, phone: payment.phone || null, plan: payment.plan || null, amount: payment.amount, months: payment.months || 1, status: payment.status, createdAt: payment.createdAt, expired: Date.now() - payment.createdAt > 26 * 3600_000 })))
})
// Últimas cobranças geradas (pagas ou não), para a tela de Cobranças e Pix
app.get('/api/payments/recent', (_request, response) => {
  const list = [...payments.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 15)
  response.json(list.map((payment) => ({ idTransaction: payment.idTransaction, name: payment.client?.name || null, phone: payment.phone || null, plan: payment.plan || null, amount: payment.amount, createdAt: payment.createdAt, paidAt: payment.paidAt || null, manual: Boolean(payment.manual), expired: !payment.paidAt && Date.now() - payment.createdAt > 26 * 3600_000 })))
})
app.post('/api/payments/:id/confirm', async (request, response) => {
  try {
    const payment = payments.get(request.params.id)
    if (!payment) return response.status(404).json({ error: 'Esse Pix não foi encontrado.' })
    if (payment.paidAt) return response.json({ ok: true, already: true })
    await applyPaidPayment(request.params.id, { manual: true })
    response.json({ ok: true })
  } catch (error) { fail(response, error) }
})
app.post('/api/payments/:id/dismiss', (request, response) => {
  const payment = payments.get(request.params.id)
  if (payment) { payments.set(payment.idTransaction, { ...payment, dismissed: true }); savePayments() }
  response.json({ ok: true })
})
app.post('/api/payments/:id/applied', (request, response) => {
  const payment = payments.get(request.params.id)
  if (payment) { payments.set(payment.idTransaction, { ...payment, applied: true }); savePayments() }
  response.json({ ok: true })
})

app.get('/api/payments/:id/status', async (request, response) => {
  try {
    const idTransaction = request.params.id
    const status = await refreshPayment(idTransaction)
    const payment = payments.get(idTransaction)
    return response.json({ idTransaction, status, paid: Boolean(payment?.paidAt), paidAt: payment?.paidAt || null })
  } catch (error) {
    return response.status(error.status || 502).json({ error: error.message })
  }
})

app.post('/api/webhooks/lofypay', async (request, response) => {
  try {
    const { idTransaction } = request.body
    if (!idTransaction) return response.status(400).json({ error: 'idTransaction ausente.' })
    await refreshPayment(idTransaction)
    return response.sendStatus(200)
  } catch (error) {
    return response.status(error.status || 502).json({ error: error.message })
  }
})

const fail = (response, error) => response.status(400).json({ error: error.message })

app.get('/api/whatsapp/status', (_request, response) => response.json(getConnection()))
app.post('/api/whatsapp/connect', async (_request, response) => { try { await connect(); response.json(getConnection()) } catch (error) { fail(response, error) } })
app.post('/api/whatsapp/reset-session', async (_request, response) => { try { await resetSession(); response.json(getConnection()) } catch (error) { fail(response, error) } })
app.post('/api/whatsapp/logout', async (_request, response) => { try { await logout(); response.json(getConnection()) } catch (error) { fail(response, error) } })
// Teste do botão: manda um código FALSO de exemplo para o número informado (use o seu), para ver se o botão aparece
app.post('/api/whatsapp/pix-button-test', async (request, response) => {
  try {
    if (!request.body.to) throw new Error('Informe o número que vai receber o teste.')
    await sendMessage({ to: request.body.to, text: 'Teste do botão “Copiar código Pix”. O código abaixo é de exemplo (não é um Pix de verdade, não pague).' })
    await sendPixButton(request.body.to, '00020126EXEMPLO-DE-CODIGO-PIX-SOMENTE-PARA-TESTE-NAO-PAGAR5204000053039865802BR5905TESTE6009SAO PAULO6304ABCD')
    response.json({ ok: true })
  } catch (error) { fail(response, error) }
})
app.post('/api/whatsapp/send', async (request, response) => {
  try {
    const { to, text, image, asPix } = request.body
    if (!to || (!text && !image)) throw new Error('Informe o destinatário e a mensagem.')
    // "asPix": o texto é o código Pix — com o botão "Copiar código Pix" quando estiver ligado em Respostas automáticas
    if (asPix && getBotConfig().renewal.pixButton) {
      try { await sendPixButton(to, text) } catch (error) { console.error('Botão Copiar código Pix falhou, enviei em texto:', error.message); await sendMessage({ to, text }) }
    } else await sendMessage({ to, text, image })
    response.json({ ok: true })
  } catch (error) { fail(response, error) }
})
app.post('/api/whatsapp/group-info', async (request, response) => { try { response.json(await groupFromLink(request.body.link)) } catch (error) { fail(response, error) } })
// Clientes, grupos, planos e mensagens moram aqui, não só no navegador — assim não somem se você abrir
// o painel de outro navegador, outra aba anônima ou outro endereço (ex.: pelo IP em vez de localhost).
app.get('/api/state', (_request, response) => response.json(getFullState()))
app.get('/api/contacts', (_request, response) => {
  const contacts = getSavedContacts()
  response.json({
    contacts,
    message: contacts.length ? undefined : 'A sessão ainda não reconheceu contatos com telefone. Conecte o WhatsApp para sincronizar ou importe uma agenda .vcf/.csv.',
  })
})
app.post('/api/state', (request, response) => {
  try {
    // Compara o plano de cada cliente ANTES de salvar: se alguém mudou de plano na tela (ex.: Sawney -> Placa),
    // atualiza o admin nos grupos agora mesmo — sem esperar o sync automático (10/30 min) nem precisar de
    // alguém mandar mensagem pro bot pra "acordar" o sistema.
    const before = new Map((getFullState().clients || []).map((client) => [client.id, `${client.plan}|${client.due}|${client.phone}`]))
    const beforeClients = getFullState().clients || []
    setSnapshot(request.body)
    // Se a lista de clientes ENCOLHER, guarda uma cópia da anterior e anota quem mandou: uma aba antiga do navegador
    // (com a lista velha) pode sobrescrever a do servidor, e cliente que some da lista é tratado como 'não cliente'.
    try {
      const beforeById = new Map(beforeClients.map((client) => [client.id, client]))
      for (const client of request.body.clients || []) {
        const old = beforeById.get(client.id)
        const who = String(client.phone || '').replace(/\D/g, '')
        if (!old) { if (beforeClients.length) logActivity('clientes', `Cliente cadastrado: ${client.name}`, `${client.phone} · ${client.plan} · vence ${client.due}`, { who, by: 'painel', ip: request.ip }); continue }
        const changes = []
        if (old.plan !== client.plan) changes.push(`plano ${old.plan} → ${client.plan}`)
        if (old.due !== client.due) changes.push(`vencimento ${old.due} → ${client.due}`)
        if (old.phone !== client.phone) changes.push(`telefone ${old.phone} → ${client.phone}`)
        if (old.name !== client.name) changes.push(`nome ${old.name} → ${client.name}`)
        if ((Number(old.value) || 0) !== (Number(client.value) || 0)) changes.push(`valor ${old.value} → ${client.value}`)
        if (changes.length) logActivity('clientes', `Cliente alterado: ${client.name}`, changes.join(' · '), { who, by: 'painel', ip: request.ip })
      }
      const nowIds = new Set((request.body.clients || []).map((client) => client.id))
      const removed = beforeClients.filter((client) => !nowIds.has(client.id))
      if (removed.length) {
        mkdirSync('data', { recursive: true })
        writeFileSync('data/clients-before-shrink.json', JSON.stringify(beforeClients))
        const logFile = 'data/state-changes.json'
        const log = existsSync(logFile) ? JSON.parse(readFileSync(logFile, 'utf8')) : []
        log.push({ at: new Date().toISOString(), from: request.ip, removed: removed.map((client) => `${client.name} (${client.phone})`) })
        writeFileSync(logFile, JSON.stringify(log.slice(-100), null, 1))
        logActivity('clientes', `Cliente(s) removido(s) da lista: ${removed.map((client) => client.name).join(', ')}`, `Lista foi de ${beforeClients.length} para ${(request.body.clients || []).length} clientes (enviado por ${request.ip}). Cópia da lista anterior em data/clients-before-shrink.json.`, { by: 'painel', ip: request.ip })
      }
    } catch { /* o registro nunca impede o salvamento */ }
    // Cliente novo, ou mudou de plano, vencimento (renovação, bônus de indicação) ou telefone: também vale rodar agora.
    // Antes só a troca de plano disparava — um cliente recém-cadastrado esperava até 10 min (e o relógio zera a cada reinício do servidor).
    const planChanged = (request.body.clients || []).some((client) => before.get(client.id) !== `${client.plan}|${client.due}|${client.phone}`)
    if (planChanged && getConnection().status === 'connected') {
      requestContractsRun() // já tem proteção própria contra rodar 2x ao mesmo tempo (reagenda sozinho)
      if (getAdminStatus().enabled) { try { runSync() } catch { /* já tem uma rodada rolando, a próxima pega a mudança */ } }
    }
    response.json({ ok: true })
  } catch (error) { fail(response, error) }
})
// Registro de atividades (tela do painel)
app.get('/api/activity', (request, response) => {
  const names = new Map((getSnapshot().groups || []).map((group) => [group.identifier, group.name]))
  const list = getActivity({ category: String(request.query.category || ''), query: String(request.query.q || ''), limit: Math.min(1000, Number(request.query.limit) || 300), before: Number(request.query.before) || 0 })
  response.json({ total: countActivity(), entries: list.map((entry) => ({ ...entry, groupName: entry.group ? names.get(entry.group) || null : null })) })
})
// Cliente cadastrado à mão (já pago): se não estiver no grupo do plano, manda o link — mesmo fluxo do Pix confirmado
app.post('/api/clients/invite', async (request, response) => {
  try {
    const { phone, name, plan } = request.body || {}
    if (String(phone || '').replace(/\D/g, '').length < 10) return response.status(400).json({ error: 'Número inválido.' })
    await handleNewPayment({ phone, name, plan })
    response.json({ ok: true })
  } catch (error) { fail(response, error) }
})
app.get('/api/trials', (_request, response) => response.json(getTrials()))
app.post('/api/trials', (request, response) => { try { response.json(startTrial(request.body || {})) } catch (error) { fail(response, error) } })
app.post('/api/trials/:key/cancel', (request, response) => { try { response.json(cancelTrial(request.params.key)) } catch (error) { fail(response, error) } })
app.get('/api/admin-events', (_request, response) => response.json(getAdminEvents().slice(-200).reverse()))
app.get('/api/admin-sync', (_request, response) => response.json(getAdminStatus()))
app.post('/api/admin-sync/config', (request, response) => { setEnabled(request.body.enabled); response.json(getAdminStatus()) })
// Divulgação de grupos: manda mensagem em massa para os grupos do bot (não só os "Grupos monitorados")
app.get('/api/broadcast/groups', async (_request, response) => { try { response.json(await listGroups()) } catch (error) { fail(response, error) } })
// Membros dos grupos escolhidos (abertos ou fechados — ler a lista não depende disso), sem repetidos, para o
// envio em massa no privado. Fora da lista: o próprio número conectado, números protegidos e quem o WhatsApp
// esconde o número (não dá para mandar mensagem sem ele).
app.post('/api/groups/members', async (request, response) => {
  try {
    const identifiers = [...new Set((request.body.groups || []).filter((id) => String(id).endsWith('@g.us')))]
    if (!identifiers.length) throw new Error('Escolha pelo menos um grupo.')
    const clients = liveClients()
    const seen = new Map()
    const skipped = { unresolved: 0, protected: 0, self: 0, duplicate: 0, foreign: 0 }
    for (const identifier of identifiers) {
      const info = await getGroupMembers(identifier)
      for (const member of info.members) {
        const phone = String(member.phone || '').replace(/\D/g, '')
        if (info.me.includes(String(member.id).split('@')[0].split(':')[0]) || (phone && info.me.includes(phone))) { skipped.self++; continue }
        if (!phone) { skipped.unresolved++; continue }
        if (isKept(phone)) { skipped.protected++; continue }
        if (!isBrazilian(phone)) { skipped.foreign++; continue }
        if (seen.has(phone)) { seen.get(phone).groups.push(info.subject); skipped.duplicate++; continue }
        const known = clients.find((client) => !String(client.phone).endsWith('@g.us') && String(client.phone).replace(/\D/g, '').slice(-8) === phone.slice(-8))
        seen.set(phone, { phone, name: known?.name || pushNameOf(phone, member.id), groups: [info.subject] })
      }
    }
    response.json({ members: [...seen.values()], skipped })
  } catch (error) { fail(response, error) }
})
// Em quais grupos um número está e se já é admin (usado no "Novo cliente", para conferir na hora).
// A lista de membros de cada grupo fica guardada por poucos segundos, para várias consultas seguidas não
// baterem toda vez no WhatsApp.
const memberCache = new Map()
const cachedMembers = async (identifier) => {
  const hit = memberCache.get(identifier)
  if (hit && Date.now() - hit.at < 3000) return hit.info
  const info = await getGroupMembers(identifier)
  memberCache.set(identifier, { at: Date.now(), info })
  return info
}
app.post('/api/groups/lookup', async (request, response) => {
  try {
    const tail = String(request.body.phone || '').replace(/\D/g, '').slice(-8)
    if (tail.length < 8) throw new Error('Número incompleto.')
    if (getConnection().status !== 'connected') throw new Error('WhatsApp não está conectado.')
    const monitored = getContracts().config.groups
    const groups = (getSnapshot().groups || []).filter((group) => String(group.identifier).endsWith('@g.us'))
    const found = []
    for (const group of groups) {
      try {
        const info = await cachedMembers(group.identifier)
        const member = info.members.find((item) => String(item.phone || '').slice(-8) === tail)
        found.push({ name: group.name, present: Boolean(member), admin: Boolean(member?.admin), monitored: Boolean(monitored[group.identifier]?.enabled) })
      } catch (error) { found.push({ name: group.name, error: error.message }) }
    }
    response.json({ groups: found })
  } catch (error) { fail(response, error) }
})
app.get('/api/broadcast/ignored', (_request, response) => response.json(getIgnored()))
app.post('/api/broadcast/ignored', (request, response) => { try { response.json(setIgnored(request.body.identifiers)) } catch (error) { fail(response, error) } })
app.get('/api/broadcast/delay', (_request, response) => response.json(getMessageDelay()))
app.post('/api/broadcast/delay', (request, response) => { try { response.json(setMessageDelay(request.body)) } catch (error) { fail(response, error) } })
app.get('/api/broadcast/status', (_request, response) => response.json(getBroadcastStatus()))
app.post('/api/broadcast/send', (request, response) => { try { response.json(startBroadcast(request.body)) } catch (error) { fail(response, error) } })
app.post('/api/broadcast/cancel', (_request, response) => { cancelBroadcast(); response.json(getBroadcastStatus()) })

app.get('/api/protected-numbers', (_request, response) => response.json(getProtectedNumbers()))
app.post('/api/protected-numbers', (request, response) => { try { response.json(setProtectedNumbers(request.body.numbers)) } catch (error) { fail(response, error) } })
app.post('/api/admin-sync/run', (request, response) => { try { response.json(runSync({ dryRun: Boolean(request.body.dryRun) })) } catch (error) { fail(response, error) } })
app.post('/api/groups/audit', async (request, response) => {
  try {
    if (Array.isArray(request.body?.clients) && Array.isArray(request.body?.groups)) setSnapshot(request.body)
    response.json(await auditGroups())
  } catch (error) { fail(response, error) }
})
app.get('/api/contracts', (_request, response) => response.json(getContracts()))
app.post('/api/contracts/config', (request, response) => { try { response.json(setContractsConfig(request.body)) } catch (error) { fail(response, error) } })
app.post('/api/contracts/missing/run', async (request, response) => { try { await runMissingCheck({ dryRun: Boolean(request.body?.dryRun) }); response.json(getContracts()) } catch (error) { fail(response, error) } })
app.post('/api/contracts/run',(request, response) => { try { response.json(runContracts({ dryRun: Boolean(request.body?.dryRun) })) } catch (error) { fail(response, error) } })
startScheduler()
startContractsScheduler()
app.get('/api/whatsapp/campaign', (_request, response) => response.json(getCampaign()))
app.post('/api/whatsapp/campaign', (request, response) => {
  try {
    const { recipients, image, minSeconds, maxSeconds } = request.body
    if (!Array.isArray(recipients) || !recipients.length) throw new Error('Nenhum destinatário.')
    startCampaign({ recipients, image, minSeconds, maxSeconds })
    response.json(getCampaign())
  } catch (error) { fail(response, error) }
})
app.post('/api/whatsapp/campaign/retry', (request, response) => { try { retryFailed({ includeUncertain: Boolean(request.body?.includeUncertain) }); response.json(getCampaign()) } catch (error) { fail(response, error) } })
app.post('/api/whatsapp/campaign/cancel', (_request, response) => { cancelCampaign(); response.json(getCampaign()) })
app.post('/api/whatsapp/campaign/pause', (_request, response) => { pauseCampaign(); response.json(getCampaign()) })
app.post('/api/whatsapp/campaign/resume', (_request, response) => { try { resumeCampaign(); response.json(getCampaign()) } catch (error) { fail(response, error) } })
app.post('/api/whatsapp/campaign/settings', (request, response) => { try { response.json(setCampaignAutoResume(request.body?.autoResume)) } catch (error) { fail(response, error) } })

// Robô no privado do WhatsApp, configurável pela tela "Respostas automáticas":
// respostas personalizadas por palavra-chave + conversa de renovação (menu de planos -> Pix copia e cola).
const lastPix = new Map()
const lastMenu = new Map()
const lastRule = new Map()
// Etapa da conversa de renovação de cada cliente. Fica salva em disco: se o servidor reiniciar entre o menu e a
// resposta do cliente (ex.: "1"), a conversa continua em vez de o bot ficar mudo.
const chatsFile = 'data/bot-chats.json'
class PersistentChats extends Map {
  constructor() {
    super()
    try { if (existsSync(chatsFile)) for (const [jid, chat] of JSON.parse(readFileSync(chatsFile, 'utf8'))) if (Date.now() - chat.at < 3600_000) super.set(jid, chat) } catch { /* arquivo ilegível: começa vazio */ }
  }
  save() { try { mkdirSync('data', { recursive: true }); writeFileSync(chatsFile, JSON.stringify([...this])) } catch (error) { console.error('Salvar conversas do bot:', error.message) } }
  set(jid, chat) { super.set(jid, chat); if (this.save) this.save(); return this }
  delete(jid) { const had = super.delete(jid); if (had) this.save(); return had }
}
const chats = new PersistentChats()
// Conversa assumida por você: quando você escreve para o cliente pelo próprio WhatsApp, o robô fica quieto naquele
// chat por este tempo (não responde "não entendi", não manda menu) — para não atropelar a sua conversa.
const humanTakeoverMs = 4 * 3600_000
const humanChats = new Map()
const takeoverKeys = ({ jid, phone }) => [jid, phone ? `tel:${String(phone).replace(/\D/g, '').slice(-8)}` : null].filter(Boolean)
onManualMessage((chat) => { for (const key of takeoverKeys(chat)) humanChats.set(key, Date.now()); chats.delete(chat.jid) })
const humanTookOver = (chat) => takeoverKeys(chat).some((key) => Date.now() - (humanChats.get(key) || 0) < humanTakeoverMs)
// Tempo que o bot "lembra" que mandou o menu de planos e está esperando o cliente escolher. Com 10 minutos,
// qualquer cliente que demorasse um pouco mais pra responder (ex.: 16 min) tinha a conversa esquecida — aí a
// resposta dele (ex.: só "2") não batia com nenhuma palavra-chave de renovação e o bot ficava mudo, sem Pix.
const chatTtl = 60 * 60_000

async function pixReply({ jid, phone, name }, plan, config, dry, months = 1) {
  const total = Math.round(plan.value * months * 100) / 100
  const mesesTexto = months > 1 ? ` (${months} meses)` : ''
  const message = render(config.pix, { nome: name, plano: plan.name, mesesTexto, meses: months, valor: brl(total) })
  // O código Pix copia-e-cola vira link sozinho no WhatsApp e, se o cliente tocar nele, o "https://" que o
  // WhatsApp acrescenta invalida o código. Por isso o cliente recebe o link da nossa página de pagamento
  // (/pay/<token>), onde copia o código ou lê o QR; o código cru só sai se não houver endereço público.
  if (dry) return [message, publicUrl() ? `${publicUrl()}/pay/pv_xxxxxxxx_xxxxxxxxxxxx (aqui vai o link da página de pagamento gerado na hora)` : '00020126… (aqui vai o código Pix copia e cola gerado na hora)']
  if (Date.now() - (lastPix.get(jid) || 0) < 30_000) return null
  lastPix.set(jid, Date.now())
  try {
    const data = await createPix(total, { name, ...(phone && { phone }) }, `WHATSAPP-${phone || jid.split('@')[0]}-${Date.now()}`, { phone, jid, plan: plan.name, months })
    console.log(`Pix ${brl(data.amount)} (${plan.name}${mesesTexto}) gerado para ${name} (${phone || jid}) — ${data.idTransaction}`)
    // Com a página própria, manda só o link (texto puro); o botão "Copiar código" só vale para o código cru
    if (data.checkoutUrl) return [message, data.checkoutUrl]
    return [message, config.pixButton ? { pixCode: data.paymentCode } : data.paymentCode]
  } catch (error) {
    console.error('Pix pelo WhatsApp:', error.message)
    lastPix.delete(jid)
    return ['Não consegui gerar o Pix agora. Tente de novo em instantes, por favor. 🙏']
  }
}

async function botReply({ jid, phone, name, text }, { dry = false } = {}) {
  if (!dry && humanTookOver({ jid, phone })) return null
  // Número protegido (bot de consulta, equipe...): o robô nunca conversa com ele, nem gera Pix, nem responde nada.
  if (phone && isKept(phone)) return null
  const bot = getBotConfig()
  if (!bot.enabled) return null
  const config = bot.renewal
  const known = findClientByPhone(phone)
  // Parceiro não paga mensalidade — não entra no fluxo de renovação/cobrança de jeito nenhum, nem se pedir.
  if (known?.plan === 'Parceiro') return null
  // Cliente já cadastrado, renovando o mesmo plano que já tem: vale o valor dele mesmo (pode ser diferente
  // do preço de tabela, negociado com esse cliente) — inclusive no Painel, cujo valor também varia por cliente.
  const plans = known?.plan && known.value > 0 ? getPlans().map((plan) => (plan.name === known.plan ? { ...plan, value: known.value } : plan)) : getPlans()
  // Nome do cadastro primeiro; sem cadastro, o nome que a pessoa usa no WhatsApp
  const who = { jid, phone, name: known?.name || name || pushNameOf(phone, jid) || 'Cliente' }
  const vars = { nome: who.name, planos: planList(plans, known?.plan), igual: sameHint(known?.plan) }
  const chat = chats.get(jid)

  if (chat && Date.now() - chat.at < chatTtl && config.enabled) {
    if (isCancel(text)) { chats.delete(jid); return [render(config.cancelled, vars)] }
    if (chat.stage === 'months') {
      const months = parseMonths(text)
      const monthsVars = { ...vars, plano: chat.plan.name }
      if (!months) {
        if ((chat.retries || 0) >= 2) { chats.delete(jid); return null }
        chats.set(jid, { ...chat, retries: (chat.retries || 0) + 1 })
        return [render(config.monthsRetry, monthsVars)]
      }
      chats.delete(jid)
      return pixReply(who, chat.plan, config, dry, months)
    }
    const plan = pickPlan(text, plans, known?.plan)
    if (plan) { chats.set(jid, { at: Date.now(), stage: 'months', plan }); return [render(config.months, { ...vars, plano: plan.name })] }
    // Não entendeu duas vezes seguidas: sai da conversa em vez de repetir o menu (a pessoa provavelmente quer falar com você)
    if ((chat.retries || 0) >= 2) { chats.delete(jid); return null }
    chats.set(jid, { ...chat, retries: (chat.retries || 0) + 1 })
    return [render(config.retry, vars)]
  }
  chats.delete(jid)

  for (const rule of bot.rules) {
    if (!rule.enabled || !rule.reply || !matchesAny(text, rule.keywords)) continue
    if (Date.now() - (lastRule.get(`${jid}:${rule.id}`) || 0) < 60_000) return null
    lastRule.set(`${jid}:${rule.id}`, Date.now())
    return [render(rule.reply, vars)]
  }

  if (!config.enabled || !wantsRenewal(text, config)) return null
  // Quem está em dia (mais dias do que soonDays para vencer) só entra na conversa se pedir "renovar" de
  // verdade. As demais palavras (pix, valor, quanto...) são ignoradas, para não ficar respondendo à toa.
  if (known?.due && !matchesAny(text, 'renov') && daysLeft(known.due) > config.soonDays) return null
  const amount = /pix|pagar|gerar/.test(norm(text)) ? amountFromMessage(text) : null
  if (amount) return pixReply(who, plans.find((plan) => plan.value === amount) || { name: 'Pix avulso', value: amount }, config, dry)
  if (Date.now() - (lastMenu.get(jid) || 0) < 60_000) return null
  lastMenu.set(jid, Date.now())
  chats.set(jid, { at: Date.now(), stage: 'plan' })
  return [render(config.menu, vars).trim()]
}

onIncomingMessage(botReply)
onGroupMessage(recordGroupMessage)

app.get('/api/bot/config', (_request, response) => response.json(getBotConfig()))
app.post('/api/bot/config', (request, response) => { try { response.json(setBotConfig(request.body)) } catch (error) { fail(response, error) } })
// Simulador da tela: mostra o que o robô responderia, sem enviar nada nem gerar Pix de verdade
app.post('/api/bot/simulate', async (request, response) => {
  const { text, name, phone, session } = request.body
  if (session === undefined || !text) return response.status(400).json({ error: 'Informe a mensagem.' })
  for (const key of lastRule.keys()) if (key.startsWith('sim:')) lastRule.delete(key)
  lastMenu.delete(`sim:${session}`)
  response.json({ replies: (await botReply({ jid: `sim:${session}`, phone: phone || null, name: name || 'Cliente', text }, { dry: true })) || [] })
})

// Reconecta sozinho se já houver sessão salva
import('node:fs').then(({ existsSync }) => { if (existsSync('.wa-auth')) connect().catch((error) => console.error('WhatsApp:', error.message)) })

// Página pública de pagamento: o cliente abre o link, copia o código ou lê o QR; o status atualiza sozinho.
app.get('/pay/:token', (_request, response) => response.set('Cache-Control', 'no-store').type('html').send(payPageHtml))
const lastPayCheck = new Map()
app.get('/api/pay/:token', async (request, response) => {
  let payment = paymentByToken(request.params.token)
  if (!payment) return response.status(404).json({ error: 'Link não encontrado.' })
  if (!payment.paidAt && process.env.LOFYPAY_SECRET && Date.now() - (lastPayCheck.get(payment.token) || 0) > 4000) {
    lastPayCheck.set(payment.token, Date.now())
    try { await refreshPayment(payment.idTransaction); payment = payments.get(payment.idTransaction) } catch { /* a consulta automática tenta de novo */ }
  }
  const expired = !payment.paidAt && Date.now() - payment.createdAt > 24 * 3600_000
  const status = payment.paidAt ? 'paid' : expired ? 'expired' : 'pending'
  const qr = status === 'pending' ? await QRCode.toDataURL(payment.paymentCode, { margin: 1, width: 320 }).catch(() => null) : null
  response.set('Cache-Control', 'no-store').json({ name: payment.client?.name || '', amount: payment.amount, ref: payment.token.split('_')[1].toUpperCase(), status, code: status === 'pending' ? payment.paymentCode : null, qr })
})

const appDir = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.join(appDir, 'dist')
app.use(express.static(distDir, {
  setHeaders: (response, filename) => {
    if (filename.endsWith('.html') || filename.includes(`${path.sep}assets${path.sep}`)) response.set('Cache-Control', 'no-store')
  },
}))
app.get('/{*splat}', (request, response, next) => request.path.startsWith('/api/') ? next() : response.sendFile(path.join(distDir, 'index.html')))

// Reinicia o bot para aplicar mudanças de código: responde, fecha o processo e o gerenciador do servidor sobe de novo
app.post('/api/restart', (_request, response) => {
  response.json({ ok: true })
  setTimeout(() => process.exit(0), 500)
})

let updateRunning = false
app.post('/api/update', (request, response) => {
  const expectedSecret = process.env.UPDATE_SECRET
  if (!expectedSecret) return response.status(503).json({ error: 'Configure UPDATE_SECRET no servidor antes de atualizar pelo painel.' })
  if (expectedSecret.length < 32) return response.status(503).json({ error: 'UPDATE_SECRET precisa ter pelo menos 32 caracteres.' })
  const supplied = Buffer.from(String(request.body?.secret || ''))
  const expected = Buffer.from(expectedSecret)
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return response.status(401).json({ error: 'Chave de atualização incorreta.' })
  if (updateRunning) return response.status(409).json({ error: 'Uma atualização já está em andamento.' })

  updateRunning = true
  exec('git pull --ff-only origin main && npm run build', { cwd: appDir, timeout: 10 * 60_000, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) {
      updateRunning = false
      const details = String(stderr || error.message).slice(-4000)
      console.error('Atualização do site falhou:', details)
      return response.status(500).json({ error: `Falha ao atualizar o site: ${details}` })
    }

    try {
      const logFile = path.join(appDir, 'logs', 'deploy-server.log')
      mkdirSync(path.dirname(logFile), { recursive: true })
      const logFd = openSync(logFile, 'a')
      const entryPoint = pathToFileURL(path.join(appDir, 'server.js')).href
      const bootstrap = `setTimeout(() => import(${JSON.stringify(entryPoint)}), 2500)`
      const replacement = spawn(process.execPath, ['--input-type=module', '-e', bootstrap], {
        cwd: appDir, detached: true, stdio: ['ignore', logFd, logFd], env: process.env, windowsHide: true,
      })
      closeSync(logFd)
      replacement.once('error', (spawnError) => console.error('Falha ao reiniciar o servidor atualizado:', spawnError.message))
      replacement.unref()
      response.json({ ok: true, output: `${stdout}${stderr}`.slice(-8000) })
      setTimeout(() => process.exit(0), 500)
    } catch (restartError) {
      updateRunning = false
      console.error('Falha ao iniciar o servidor atualizado:', restartError.message)
      return response.status(500).json({ error: `O build terminou, mas o servidor não pôde ser reiniciado: ${restartError.message}` })
    }
  })
})

const server = app.listen(port, () => { console.log(`Checkauto em http://localhost:${port}`); logActivity('sistema', 'Servidor iniciado', `Porta ${port}`) })
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `Porta ${port} já está em uso. Feche o outro processo ou defina PORT.` : error)
  process.exit(1)
})
