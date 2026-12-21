import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Image as ImageIcon, Send, X } from 'lucide-react'

// Sem VITE_API_URL definido, usa o mesmo endereço de onde a página foi aberta — assim funciona tanto em
// localhost quanto pelo IP da rede (celular), já que o servidor serve o site e a API na mesma porta.
export const API = import.meta.env.VITE_API_URL || window.location.origin
const money = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value)

export const defaultTemplates = [
  { id: 'vencimento', name: 'Vencimento próximo', text: 'Olá, {nome}! 👋\n\nPassando para avisar que seu acesso ao *{plano}* vence {dias} ({vencimento}).\n\nPara renovar, o valor é *{valor}*. Posso te enviar o Pix?' },
  { id: 'hoje', name: 'Vence hoje', text: 'Olá, {nome}! Seu acesso ao *{plano}* vence *hoje* ({vencimento}).\n\nRenove agora por *{valor}* para não ficar sem acesso. Me avise que envio o Pix. 🙏' },
  { id: 'vencido', name: 'Vencido', text: 'Olá, {nome}! Seu acesso ao *{plano}* venceu {dias} ({vencimento}).\n\nPara reativar é só renovar por *{valor}*. Quer que eu envie o Pix?' },
  { id: 'renovacao', name: 'Renovação confirmada', text: '✅ Pagamento recebido, {nome}! Obrigado.\n\nSeu acesso ao *{plano}* foi renovado. Qualquer dúvida é só chamar. 🚀' },
  { id: 'pix', name: 'Cobrança Pix', text: 'Olá, {nome}! Segue a cobrança do *{plano}*: *{valor}*.\n\nAssim que pagar, me mande o comprovante que libero na hora.' },
  { id: 'boasvindas', name: 'Boas-vindas', text: 'Olá, {nome}! Seja bem-vindo(a) ao *{plano}*! 🎉\n\nSeu acesso já está liberado. Se precisar de ajuda, é só chamar aqui.' },
  { id: 'aviso', name: 'Aviso geral', text: 'Olá, {nome}! Aviso importante: estamos com uma atualização no sistema. Se notar alguma instabilidade, fale comigo por aqui.' },
  { id: 'nc-aviso', name: 'Não cliente · Aviso do grupo', text: 'Olá! 👋 Aqui é do *{grupo}*.\n\nNão encontrei seu número no cadastro de clientes. Para continuar no grupo é preciso ter um plano ativo:\n\n• *Sawney* — {valor_sawney}\n• *Sawney + Placa* — {valor_placa}\n• *Painel* — {valor_painel}\n\nResponda *renovar* que eu te envio o Pix na hora. 🙏' },
  { id: 'nc-sawney', name: 'Não cliente · Grupo Sawney', text: 'Olá! Vi que você está no grupo *{grupo}*, mas ainda não é cliente. 😊\n\nO plano *Sawney* (acesso ao grupo) custa *{valor_sawney}* por mês.\n\nQuer entrar? Responda *renovar* e escolha a opção 1 que eu envio o Pix.' },
  { id: 'nc-placa', name: 'Não cliente · Grupo Placa', text: 'Olá! Vi que você está no grupo *{grupo}*, mas ainda não é cliente. 😊\n\nO plano *Sawney + Placa* (grupo + consulta de placas) custa *{valor_placa}* por mês.\n\nQuer entrar? Responda *renovar* e escolha a opção 2 que eu envio o Pix.' },
  { id: 'nc-painel', name: 'Não cliente · Painel', text: 'Olá! Você está no grupo *{grupo}*, mas ainda não é cliente. 😊\n\nO *Painel* completo custa *{valor_painel}* por mês.\n\nQuer assinar? Responda *renovar* e escolha a opção 3 que eu envio o Pix.' },
  { id: 'nc-remocao', name: 'Não cliente · Aviso de remoção', text: 'Olá! Seu número está no *{grupo}* sem cadastro ativo. ⚠️\n\nSe não regularizar hoje, você será removido do grupo. Para regularizar responda *renovar* que eu envio o Pix.' },
]

export const loadTemplates = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('checkauto-templates') || 'null')
    if (!Array.isArray(saved) || !saved.length) return defaultTemplates
    // Mensagens novas do sistema entram uma única vez; as que você apagou não voltam
    const seen = JSON.parse(localStorage.getItem('checkauto-templates-seen') || '[]')
    const fresh = defaultTemplates.filter((template) => !seen.includes(template.id) && !saved.some((item) => item.id === template.id))
    localStorage.setItem('checkauto-templates-seen', JSON.stringify(defaultTemplates.map((template) => template.id)))
    return fresh.length ? [...saved, ...fresh] : saved
  } catch { return defaultTemplates }
}

export const daysLeft = (due) => Math.round((new Date(`${due}T12:00:00`) - new Date().setHours(12, 0, 0, 0)) / 86400000)

const firstName = (client) => {
  const word = String(client.name || '').match(/\p{L}[\p{L}'-]*/u)?.[0]
  return word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : 'cliente'
}

const daysText = (days) => days === 0 ? 'hoje' : days === 1 ? 'amanhã' : days > 1 ? `em ${days} dias` : days === -1 ? 'ontem' : `há ${-days} dias`

// Preços dos planos (a tela atualiza quando você muda em Planos e valores)
let planPrices = { sawney: 15, placa: 30, painel: 100 }
export const setPlanPrices = (plans) => {
  const price = (test, fallback) => plans.find((plan) => test(plan.name.toLowerCase()))?.value ?? fallback
  planPrices = { sawney: price((name) => name === 'sawney', 15), placa: price((name) => name.includes('placa'), 30), painel: price((name) => name === 'painel', 100) }
}

// extra: { grupo } para mensagens de quem está num grupo
export const fillTemplate = (text, client, extra = {}) => {
  const hasDue = Boolean(client.due)
  const vars = {
    nome: firstName(client), plano: client.plan ?? '', valor: client.value == null ? '' : money(client.value),
    vencimento: hasDue ? new Date(`${client.due}T12:00:00`).toLocaleDateString('pt-BR') : '', dias: hasDue ? daysText(daysLeft(client.due)) : '',
    grupo: extra.grupo ?? client.group ?? '', valor_sawney: money(planPrices.sawney), valor_placa: money(planPrices.placa), valor_painel: money(planPrices.painel),
  }
  return text.replace(/\{(\w+)\}/g, (match, key) => vars[key] ?? match)
}

// Aceita qualquer formato digitado: +55 94 9128-7627, (94) 99128-7627, 94991287627...
export const toDigits = (phone) => {
  const digits = String(phone).replace(/\D/g, '').replace(/^0+/, '')
  return digits.length === 10 || digits.length === 11 ? `55${digits}` : digits
}

export const jidOf = (client) => {
  if (String(client.phone).endsWith('@g.us')) return client.phone
  const digits = toDigits(client.phone)
  if (digits) return digits
  return typeof client.id === 'string' && client.id.includes('@') ? client.id : ''
}

export const call = async (path, options) => {
  const response = await fetch(`${API}${path}`, options && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options) })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Falha na requisição.')
  return data
}

export const fetchConfirmed = () => call('/api/payments/confirmed')
export const ackPayment = (id) => call(`/api/payments/${id}/applied`, {})
export const fetchGroupInfo = (link) => call('/api/whatsapp/group-info', { link })

const readImage = (file, done) => {
  if (file.size > 5 * 1024 * 1024) return done(null, 'A imagem precisa ter no máximo 5 MB.')
  const reader = new FileReader()
  reader.onload = () => done(reader.result)
  reader.readAsDataURL(file)
}

// Números protegidos (bot de consulta de cada grupo, equipe...): o sistema nunca manda mensagem para eles.
export function useProtectedNumbers() {
  const [list, setList] = useState([])
  const load = useCallback(async () => { try { setList(await call('/api/protected-numbers')) } catch { /* servidor offline: mantém a última lista conhecida */ } }, [])
  useEffect(() => { load(); const timer = setInterval(load, 15000); return () => clearInterval(timer) }, [load])
  return list
}
export const isProtectedPhone = (phone, list) => list.includes(toDigits(phone).slice(-8))

// Confere em quais grupos um número está e se já é admin. Com "interval", repete sozinho (para acompanhar a promoção).
export function useGroupLookup(phone, { interval = 0, timeout = 300000 } = {}) {
  const [state, setState] = useState({ groups: null, error: '', loading: false })
  const digits = toDigits(phone)
  const valid = digits.length >= 12
  useEffect(() => {
    if (!valid) return undefined
    let alive = true
    const started = Date.now()
    let timer
    const run = async () => {
      setState((old) => ({ ...old, loading: true }))
      try { const data = await call('/api/groups/lookup', { phone: digits }); if (alive) setState({ groups: data.groups, error: '', loading: false }) }
      catch (failure) { if (alive) setState({ groups: null, error: failure.message, loading: false }) }
      if (alive && interval && Date.now() - started < timeout) timer = setTimeout(run, interval)
    }
    timer = setTimeout(run, interval ? 0 : 700)
    return () => { alive = false; clearTimeout(timer) }
  }, [digits, valid, interval, timeout])
  return valid ? state : { groups: null, error: '', loading: false }
}

const groupBadge = (group) => group.error ? `⚠️ ${group.name}: ${group.error === 'item-not-found' ? 'grupo não encontrado no WhatsApp; atualize o ID em Grupos monitorados' : group.error}` : !group.present ? '' : group.admin ? `✅ ${group.name} — já é admin` : group.monitored ? `⏳ ${group.name} — está no grupo, aguardando virar admin` : `⚠️ ${group.name} — está no grupo, mas esse grupo não tem monitoramento ligado (não vira admin sozinho)`

// Mostra, ao digitar o número no cadastro, em quais grupos a pessoa já está
export function GroupPresence({ phone }) {
  const { groups, error, loading } = useGroupLookup(phone)
  if (error) return <small className="presence">{error}</small>
  if (!groups) return loading ? <small className="presence">Procurando nos grupos…</small> : null
  const inside = groups.filter((group) => group.present || group.error)
  return <small className="presence">{inside.length ? inside.map((group) => <span key={group.name}>{groupBadge(group)}</span>) : 'Não está em nenhum dos seus grupos ainda.'}</small>
}

// Depois de salvar: confere de poucos em poucos segundos se a pessoa já virou admin
export function PromotionWatch({ watch, close }) {
  const { groups, error } = useGroupLookup(watch.phone, { interval: 5000 })
  const inside = (groups || []).filter((group) => group.present)
  const done = inside.length > 0 && inside.every((group) => group.admin)
  return <div className="promotion-watch">
    <button type="button" className="icon-button" onClick={close}><X size={15} /></button>
    <b>{watch.name}</b>
    {error ? <small>{error}</small> : !groups ? <small>Conferindo os grupos…</small> : inside.length === 0 ? <small>Ainda não está em nenhum grupo. Assim que entrar, o sistema promove.</small> : inside.map((group) => <small key={group.name}>{groupBadge(group)}</small>)}
    {done && <small><b>Tudo certo!</b> Pode fechar este aviso.</small>}
  </div>
}

export function useWhatsApp() {
  const [state, setState] = useState({ status: 'offline', qr: null, number: null })
  const refresh = useCallback(async () => { try { setState(await call('/api/whatsapp/status')) } catch { setState({ status: 'offline', qr: null, number: null }) } }, [])
  useEffect(() => { refresh(); const timer = setInterval(refresh, 3000); return () => clearInterval(timer) }, [refresh])
  const act = async (path) => { try { setState(await call(path, {})) } catch (error) { return error.message } }
  return { ...state, refresh, connect: () => act('/api/whatsapp/connect'), logout: () => act('/api/whatsapp/logout'), resetSession: () => act('/api/whatsapp/reset-session') }
}

const statusLabel = { connected: 'conectado', qr: 'aguardando QR Code', connecting: 'conectando…', disconnected: 'desconectado', offline: 'servidor fora do ar' }

export function WhatsAppChip({ wa, onClick }) {
  return <button className="connection-chip" onClick={onClick}><i className={wa.status === 'connected' ? 'on' : wa.status === 'qr' || wa.status === 'connecting' ? 'wait' : 'off'} /><span>WhatsApp<span className="chip-status"> {statusLabel[wa.status]}{wa.number && ` · ${wa.number}`}</span></span></button>
}

export function WhatsAppPanel({ wa }) {
  return <div className="wa-panel">
    <p className="wa-status"><WhatsAppChip wa={wa} onClick={() => {}} /></p>
    {wa.status === 'offline' && <p className="hint">O servidor não respondeu. Rode <b>npm start</b> e recarregue a página.</p>}
    {wa.status === 'disconnected' && <><p className="hint">Conecte um número para enviar as mensagens. Ele entra como um aparelho conectado, sem afetar o seu bot atual.</p><button className="button primary" onClick={wa.connect}>Conectar WhatsApp</button></>}
    {wa.status === 'connecting' && <p className="hint">Iniciando conexão…</p>}
    {['connected', 'disconnected', 'connecting'].includes(wa.status) && <><button className="button ghost" onClick={() => window.confirm('Reiniciar o bot? Apaga as chaves da sessão e mantém só o creds.json. O número continua conectado, sem QR Code.') && wa.resetSession()}>Reiniciar bot (limpar sessão)</button><p className="hint">Use se o bot travar ou não responder. Mantém o número conectado.</p></>}
    {wa.status === 'qr' && wa.qr && <><img className="qr" src={wa.qr} alt="QR Code do WhatsApp" /><p className="hint">No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho → aponte para este código.</p></>}
    {wa.status === 'connected' && <><p className="hint">Tudo pronto para enviar mensagens.</p><button className="button ghost" onClick={() => window.confirm('Desconectar este WhatsApp?') && wa.logout()}>Desconectar</button></>}
  </div>
}

function ImagePicker({ image, setImage }) {
  const [error, setError] = useState('')
  return <div className="image-picker">
    {image ? <div className="image-preview"><img src={image} alt="Pré-visualização" /><button type="button" className="icon-button" onClick={() => setImage(null)}><X size={16} /></button></div>
      : <label className="button ghost"><ImageIcon size={16} /> Anexar imagem<input type="file" accept="image/*" hidden onChange={(event) => { const file = event.target.files[0]; event.target.value = ''; if (file) readImage(file, (data, message) => { setError(message || ''); if (data) setImage(data) }) }} /></label>}
    {error && <small className="error">{error}</small>}
  </div>
}

function TemplateChips({ templates, selected, pick }) {
  return <div className="chips">{templates.map((template) => <button type="button" key={template.id} className={`chip ${selected === template.id ? 'active' : ''}`} onClick={() => pick(template)}>{template.name}</button>)}</div>
}

export function SendForm({ client, templates, wa, close, setToast, initialTemplate, focus, protectedNumbers = [] }) {
  // focus 'notClient' mostra primeiro as mensagens para quem não é cliente
  const ordered = [...templates].sort((a, b) => Number(b.id.startsWith('nc-')) - Number(a.id.startsWith('nc-'))).sort((a, b) => focus === 'notClient' ? 0 : Number(a.id.startsWith('nc-')) - Number(b.id.startsWith('nc-')))
  const first = templates.find((item) => item.id === initialTemplate) || ordered[0]
  const extra = { grupo: client.group }
  const [templateId, setTemplateId] = useState(first.id)
  const [text, setText] = useState(() => fillTemplate(first.text, client, extra))
  const [image, setImage] = useState(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const protectedClient = isProtectedPhone(client.phone, protectedNumbers)
  const send = async () => {
    setSending(true); setError('')
    try { await call('/api/whatsapp/send', { to: jidOf(client), text, image }); setToast(`Mensagem enviada para ${client.name || client.phone}`); close() }
    catch (failure) { setError(failure.message) } finally { setSending(false) }
  }
  return <div className="message-form">
    <p className="hint"><b>{client.name || 'Não é cliente'}</b> · enviando para <b>{phoneText(jidOf(client).split('@')[0])}</b>{client.group && <> · grupo <b>{client.group}</b></>}{client.due && <> · vence {daysText(daysLeft(client.due))}</>}</p>
    <TemplateChips templates={ordered} selected={templateId} pick={(template) => { setTemplateId(template.id); setText(fillTemplate(template.text, client, extra)) }} />
    <textarea rows={7} value={text} onChange={(event) => setText(event.target.value)} />
    <ImagePicker image={image} setImage={setImage} />
    {protectedClient && <p className="error">Este número está protegido (bot de consulta, equipe...). O sistema não manda mensagem para ele.</p>}
    {wa.status !== 'connected' && <p className="error">WhatsApp desconectado. Conecte pelo indicador no topo da página.</p>}
    {error && <p className="error">{error}</p>}
    <div className="modal-actions"><button type="button" className="button ghost" onClick={close}>Cancelar</button><button type="button" className="button primary" disabled={sending || protectedClient || wa.status !== 'connected' || (!text.trim() && !image)} onClick={send}><Send size={16} /> {sending ? 'Enviando…' : 'Enviar'}</button></div>
  </div>
}

// "Prestes a vencer" = de hoje até N dias; "Em dia" = mais de N dias; "Vencidos" = já passou da data.
// Parceiros não pagam: ficam fora de vencidos, prestes a vencer e em dia (só entram em "Todos" e na lista filtrada)
const billable = (client) => client.plan !== 'Parceiro'
const audiences = [
  { id: 'expired', label: 'Todos os vencidos', template: 'vencido', test: (client) => billable(client) && daysLeft(client.due) < 0 },
  { id: 'soon', label: 'Todos prestes a vencer', template: 'vencimento', test: (client, limit) => { const days = daysLeft(client.due); return billable(client) && days >= 0 && days <= limit } },
  { id: 'active', label: 'Todos em dia conosco', template: 'aviso', test: (client, limit) => billable(client) && daysLeft(client.due) > limit },
  { id: 'painelExpired', label: 'Painel · vencidos', template: 'vencido', test: (client) => client.plan === 'Painel' && daysLeft(client.due) < 0 },
  { id: 'painelActive', label: 'Painel · em dia', template: 'aviso', test: (client, limit) => client.plan === 'Painel' && daysLeft(client.due) > limit },
  { id: 'all', label: 'Todos os clientes', template: 'aviso', test: () => true },
  { id: 'list', label: 'Lista filtrada na tela', template: null, test: null },
  { id: 'groups', label: 'Membros de grupos do WhatsApp', template: 'aviso', test: null },
]

const loadDelay = () => { try { return { min: 30, max: 60, ...JSON.parse(localStorage.getItem('checkauto-delay') || '{}') } } catch { return { min: 30, max: 60 } } }
const duration = (seconds) => seconds >= 3600 ? `${Math.floor(seconds / 3600)}h ${Math.round((seconds % 3600) / 60)}min` : `${Math.max(1, Math.round(seconds / 60))} min`

export function BulkForm({ clients: allClients, filtered: filteredClients, templates, wa, close, setToast, protectedNumbers = [] }) {
  // Números protegidos (bot de consulta, equipe...) nunca entram como destinatários, em nenhum público
  const clients = allClients.filter((client) => !isProtectedPhone(client.phone, protectedNumbers))
  const filtered = filteredClients.filter((client) => !isProtectedPhone(client.phone, protectedNumbers))
  const [audience, setAudience] = useState('expired')
  const [templateId, setTemplateId] = useState(templates.find((item) => item.id === 'vencido')?.id || templates[0].id)
  const [text, setText] = useState(() => (templates.find((item) => item.id === 'vencido') || templates[0]).text)
  const [image, setImage] = useState(null)
  const [delay, setDelay] = useState(loadDelay)
  const [excluded, setExcluded] = useState(() => new Set())
  const [campaign, setCampaign] = useState(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now())
  const dismissed = useRef(false)

  const [limit, setLimit] = useState(3)
  const [dirty, setDirty] = useState(false)
  // Membros de grupos do WhatsApp: escolhe os grupos (abertos ou fechados), lê todos os membros e envia com delay
  const [groupList, setGroupList] = useState(null)
  const [pickedGroups, setPickedGroups] = useState(() => new Set())
  const [loaded, setLoaded] = useState(null)
  const [loadingMembers, setLoadingMembers] = useState(false)
  useEffect(() => {
    if (audience !== 'groups' || groupList || wa.status !== 'connected') return
    call('/api/broadcast/groups').then(setGroupList).catch((failure) => setError(failure.message))
  }, [audience, groupList, wa.status])
  const loadMembers = async () => {
    setError(''); setLoadingMembers(true)
    try {
      const data = await call('/api/groups/members', { groups: [...pickedGroups] })
      setLoaded({ ...data, members: data.members.map((member) => ({ id: member.phone, name: member.name, phone: member.phone, group: member.groups.join(', ') })) })
      setExcluded(new Set())
    } catch (failure) { setError(failure.message) } finally { setLoadingMembers(false) }
  }
  const limitDays = Math.max(0, Number(limit) || 0)
  const base = audience === 'groups' ? (loaded?.members || []).filter((client) => !isProtectedPhone(client.phone, protectedNumbers)) : audience === 'list' ? filtered : clients.filter((client) => audiences.find((item) => item.id === audience).test(client, limitDays))
  const counts = Object.fromEntries(audiences.filter((item) => item.test).map((item) => [item.id, clients.filter((client) => item.test(client, limitDays)).length]))
  const changeAudience = (id) => {
    setAudience(id)
    setExcluded(new Set())
    const suggested = templates.find((item) => item.id === audiences.find((entry) => entry.id === id).template)
    if (suggested && !dirty) { setTemplateId(suggested.id); setText(suggested.text) }
  }
  const recipients = base.filter((client) => !excluded.has(client.id))
  const min = Math.max(1, Number(delay.min) || 1)
  const max = Math.max(min, Number(delay.max) || min)
  const estimate = recipients.length * ((min + max) / 2)

  useEffect(() => {
    let alive = true
    // Depois de "Novo envio", o resultado antigo (que o servidor continua guardando) não deve voltar para a tela
    const load = async () => { try { const data = await call('/api/whatsapp/campaign'); if (alive) setCampaign(data.total && (data.running || data.resumable || !dismissed.current) ? data : null) } catch { /* servidor offline */ } }
    load()
    const timer = setInterval(() => { load(); setNow(Date.now()) }, 1000)
    return () => { alive = false; clearInterval(timer) }
  }, [])

  const start = async () => {
    setError('')
    if (!window.confirm(`Enviar para ${recipients.length} contatos? Tempo estimado: ${duration(estimate)}.`)) return
    try {
      localStorage.setItem('checkauto-delay', JSON.stringify({ min, max }))
      const data = await call('/api/whatsapp/campaign', { image, minSeconds: min, maxSeconds: max, recipients: recipients.map((client) => ({ to: jidOf(client), name: client.name, text: fillTemplate(text, client) })) })
      dismissed.current = false
      setCampaign(data); setToast('Envio em massa iniciado')
    } catch (failure) { setError(failure.message) }
  }
  const campaignAction = async (path, body = {}) => { setError(''); try { setCampaign(await call(path, body)) } catch (failure) { setError(failure.message) } }
  const cancel = () => window.confirm('Cancelar este envio? Quem ainda não recebeu não será mais contatado.') && campaignAction('/api/whatsapp/campaign/cancel')
  const clock = (time) => (time ? new Date(time).toLocaleString('pt-BR') : '—')

  if (campaign) {
    const stateLabel = { pending: 'Aguardando início', running: 'Enviando', paused: 'Pausada', interrupted: 'Interrompida', completed: 'Concluída', failed: 'Falhou', cancelled: 'Cancelada' }
    return <div className="message-form">
      <p className="hint"><b>{stateLabel[campaign.state] || campaign.state}</b>{campaign.running && campaign.current && <> · agora: {campaign.current}</>}{campaign.interruptReason && !campaign.running && <> · {campaign.interruptReason}</>}</p>
      <div className="progress"><i style={{ width: `${campaign.percent}%` }} /></div>
      <p className="hint"><b>{campaign.percent}%</b> · {campaign.done} de {campaign.total} · {campaign.sent} enviadas · {campaign.pending} pendentes · {campaign.failed} com falha{campaign.uncertain > 0 && <> · {campaign.uncertain} incertas</>}{campaign.skipped > 0 && <> · {campaign.skipped} repetidas ignoradas</>}</p>
      {campaign.running && campaign.nextAt && <p className="hint">Próxima em {Math.max(0, Math.round((campaign.nextAt - now) / 1000))}s</p>}
      <p className="hint">Último envio: {campaign.lastSent ? `${campaign.lastSent.name || String(campaign.lastSent.to).split('@')[0]} · ${clock(campaign.lastSent.at)}` : '—'} · Última atividade: {clock(campaign.lastActivityAt)}</p>
      {campaign.resumeFrom && <p className="hint"><b>Será retomada a partir do contato {campaign.resumeFrom.index} de {campaign.total}</b>{campaign.resumeFrom.name && <> ({campaign.resumeFrom.name})</>}. Quem já recebeu não recebe de novo.</p>}
      {campaign.uncertain > 0 && <p className="hint">Incertas: o envio foi interrompido na hora de mandar e não dá para saber se a mensagem saiu. Elas não são reenviadas sozinhas, para não duplicar.</p>}
      <label className="hint"><input type="checkbox" checked={Boolean(campaign.autoResume)} onChange={(event) => campaignAction('/api/whatsapp/campaign/settings', { autoResume: event.target.checked })} /> Retomar sozinho se o envio for interrompido (queda, reinício do servidor)</label>
      <div className="send-log">{[...campaign.log].reverse().map((entry, index) => <div key={index} className={entry.ok ? 'ok' : 'bad'}>{entry.ok ? '✔' : entry.state === 'uncertain' ? '?' : '✖'} {entry.name || entry.to}{!entry.ok && ` (${String(entry.to).split('@')[0]})`}{entry.error && ` — ${entry.error}`}</div>)}</div>
      {error && <p className="error">{error}</p>}
      <div className="modal-actions">
        {campaign.running && <><button className="button ghost" onClick={() => campaignAction('/api/whatsapp/campaign/pause')}>Pausar</button><button className="button ghost" onClick={cancel}>Cancelar envio</button></>}
        {campaign.resumable && <><button className="button primary" disabled={wa.status !== 'connected'} onClick={() => campaignAction('/api/whatsapp/campaign/resume')}>Retomar envio</button><button className="button ghost" onClick={cancel}>Cancelar envio</button></>}
        {!campaign.running && !campaign.resumable && <>
          {campaign.failed > 0 && <button className="button ghost" disabled={wa.status !== 'connected'} onClick={() => campaignAction('/api/whatsapp/campaign/retry')}>Reenviar {campaign.failed} falha{campaign.failed > 1 ? 's' : ''}</button>}
          {campaign.uncertain > 0 && <button className="button ghost" disabled={wa.status !== 'connected'} onClick={() => window.confirm('Reenviar também as incertas? Quem já tinha recebido vai receber de novo.') && campaignAction('/api/whatsapp/campaign/retry', { includeUncertain: true })}>Reenviar incertas</button>}
          <button className="button ghost" onClick={() => { dismissed.current = true; setCampaign(null) }}>Novo envio</button><button className="button primary" onClick={close}>Fechar</button>
        </>}
      </div>
    </div>
  }

  return <div className="message-form">
    <div className="form-row">
      <label>Enviar para<select value={audience} onChange={(event) => changeAudience(event.target.value)}>{audiences.map((item) => <option key={item.id} value={item.id}>{item.label}{item.test ? ` (${counts[item.id]})` : item.id === 'groups' ? '' : ` (${filtered.length})`}</option>)}</select></label>
      <label>Delay mínimo (s)<input type="number" min="1" value={delay.min} onChange={(event) => setDelay({ ...delay, min: event.target.value })} /></label>
      <label>Delay máximo (s)<input type="number" min="1" value={delay.max} onChange={(event) => setDelay({ ...delay, max: event.target.value })} /></label>
    </div>
    {audience === 'groups' && <div className="group-picker">
      {wa.status !== 'connected' ? <p className="hint">Conecte o WhatsApp para listar os grupos.</p> : !groupList ? <p className="hint">Carregando grupos…</p> : <>
        <div className="recipient-list">{groupList.map((group) => <label key={group.identifier}><input type="checkbox" checked={pickedGroups.has(group.identifier)} onChange={() => { setLoaded(null); setPickedGroups((set) => { const next = new Set(set); if (next.has(group.identifier)) next.delete(group.identifier); else next.add(group.identifier); return next }) }} />{group.name} <small>{group.size} membros · {group.announce ? 'fechado' : 'aberto'}</small></label>)}</div>
        <button type="button" className="button ghost" disabled={!pickedGroups.size || loadingMembers} onClick={loadMembers}>{loadingMembers ? 'Lendo membros…' : loaded ? 'Atualizar membros' : `Carregar membros de ${pickedGroups.size} grupo(s)`}</button>
        {loaded && <small className="hint">Fora da lista: {loaded.skipped.self} este número · {loaded.skipped.protected} protegidos · {loaded.skipped.unresolved} com número oculto pelo WhatsApp · {loaded.skipped.foreign} de fora do Brasil · {loaded.skipped.duplicate} repetidos entre grupos.</small>}
      </>}
    </div>}
    {(audience === 'soon' || audience === 'active' || audience === 'painelActive') && <label className="limit-row">Prestes a vencer = faltam até <input type="number" min="0" value={limit} onChange={(event) => setLimit(event.target.value)} /> dias (quem tem mais que isso está em dia)</label>}
    {min < 15 && <p className="error">Intervalos curtos aumentam o risco de banimento do número.</p>}
    <TemplateChips templates={templates} selected={templateId} pick={(template) => { setTemplateId(template.id); setText(template.text); setDirty(false) }} />
    <textarea rows={6} value={text} onChange={(event) => { setText(event.target.value); setDirty(true) }} />
    <small className="hint">Variáveis: {'{nome} {plano} {valor} {vencimento} {dias} {grupo} {valor_sawney} {valor_placa} {valor_painel}'} — cada contato recebe com os próprios dados.</small>
    <ImagePicker image={image} setImage={setImage} />
    <div className="recipient-list">{base.length === 0 ? <p className="hint">{audience === 'groups' ? 'Escolha os grupos e carregue os membros.' : 'Nenhum contato nesse grupo.'}</p> : base.map((client) => <label key={client.id}><input type="checkbox" checked={!excluded.has(client.id)} onChange={() => setExcluded((set) => { const next = new Set(set); if (next.has(client.id)) next.delete(client.id); else next.add(client.id); return next })} />{client.name} <small>{client.phone}{audience === 'groups' && client.group ? ` · ${client.group}` : ''}</small></label>)}</div>
    <p className="hint"><b>{recipients.length}</b> contatos · tempo estimado <b>{duration(estimate)}</b></p>
    {wa.status !== 'connected' && <p className="error">WhatsApp desconectado. Conecte pelo indicador no topo da página.</p>}
    {error && <p className="error">{error}</p>}
    <div className="modal-actions"><button className="button ghost" onClick={close}>Cancelar</button><button className="button primary" disabled={!recipients.length || wa.status !== 'connected' || (!text.trim() && !image)} onClick={start}><Send size={16} /> Iniciar envio</button></div>
  </div>
}

export const pushState = (snapshot) => call('/api/state', snapshot)
export const fetchState = () => call('/api/state')
export const requestCashout = (payload) => call('/api/cashout', payload)
export const fetchCashouts = () => call('/api/cashout')
export const fetchBalance = () => call('/api/balance')

const actionLabel = { promote: 'virou admin', demote: 'perdeu admin' }

// Números que nunca são mexidos por "Admins automáticos" nem por "Monitoramento de contratos" — nem marcados,
// nem perdem admin. Serve para o bot de consulta de cada grupo, a equipe etc. Vale na hora, sem reiniciar o servidor.
// O servidor só guarda os 8 dígitos finais (para reconhecer o número em qualquer formato); aqui em cima,
// o navegador guarda o que você digitou (com DDI e DDD) só para mostrar formatado depois.
const protectedTail = (value) => String(value || '').replace(/\D/g, '').slice(-8)
const sameSet = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join()

const timeAgo = (at) => {
  const minutes = Math.round((Date.now() - at) / 60000)
  if (minutes < 60) return `há ${Math.max(1, minutes)} min`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `há ${hours}h`
  return `há ${Math.round(hours / 24)} dias`
}

// Clientes que pediram para renovar (Pix gerado) mas ainda sem pagamento confirmado no sistema. Serve para
// quando o cliente paga por fora e a confirmação automática falha: o admin marca como pago manualmente.
export function RenewalRequests({ setToast }) {
  const [list, setList] = useState(null)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => { try { setList(await call('/api/payments/pending')) } catch { setList(null) } }, [])
  useEffect(() => { load(); const timer = setInterval(load, 8000); return () => clearInterval(timer) }, [load])
  if (!list) return null

  const confirm = async (payment) => {
    if (!window.confirm(`Confirmar que ${payment.name || payment.phone} pagou ${money(payment.amount)}?\n\nIsso renova o contrato, tira e/ou dá admin no grupo conforme o plano, e avisa a pessoa no WhatsApp.`)) return
    setBusy(payment.idTransaction); setError('')
    try { await call(`/api/payments/${payment.idTransaction}/confirm`, {}); setToast(`Renovação de ${payment.name || payment.phone} confirmada`); load() }
    catch (failure) { setError(failure.message) } finally { setBusy(null) }
  }
  const dismiss = async (payment) => {
    if (!window.confirm(`Tirar ${payment.name || payment.phone} da lista sem marcar como pago?`)) return
    setBusy(payment.idTransaction)
    try { await call(`/api/payments/${payment.idTransaction}/dismiss`, {}); load() } catch (failure) { setError(failure.message) } finally { setBusy(null) }
  }

  if (!list.length) return null
  return <section className="panel-card contract-card">
    <div className="contract-head"><div><h2>Pedidos de renovação pendentes ({list.length})</h2><p className="hint">Clientes que pediram Pix e ainda não têm pagamento confirmado no sistema. Se a pessoa pagou por fora (ou a confirmação automática falhou), marque como pago aqui — funciona igual à confirmação automática: renova o contrato, ajusta o grupo e avisa a pessoa no WhatsApp.</p></div></div>
    {error && <p className="error">{error}</p>}
    <div className="audit-scroll"><table className="audit-table"><thead><tr><th>Cliente</th><th>Plano</th><th>Valor</th><th>Pedido</th><th /></tr></thead><tbody>
      {list.map((payment) => <tr key={payment.idTransaction}>
        <td>{payment.name || <span className="muted">—</span>}<br /><small className="muted">{phoneText(payment.phone)}</small></td>
        <td>{payment.plan || '—'}{payment.months > 1 && ` · ${payment.months} meses`}</td>
        <td className="mono">{money(payment.amount)}</td>
        <td>{timeAgo(payment.createdAt)}{payment.expired && <><br /><span className="tag expired">Pix expirado</span></>}</td>
        <td className="row-action"><button type="button" className="send-btn" disabled={busy === payment.idTransaction} onClick={() => confirm(payment)}>✅ Marcar como pago</button> <button type="button" className="icon-button" title="Ignorar" disabled={busy === payment.idTransaction} onClick={() => dismiss(payment)}><X size={15} /></button></td>
      </tr>)}
    </tbody></table></div>
  </section>
}

export function ProtectedNumbers() {
  const [numbers, setNumbers] = useState(null)
  const [text, setText] = useState('')
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    call('/api/protected-numbers').then((list) => {
      setNumbers(list)
      let raw = []
      try { raw = JSON.parse(localStorage.getItem('checkauto-protected-raw') || '[]') } catch { /* sem cache */ }
      // Só usa o texto formatado guardado no navegador se ele bater exatamente com o que está salvo no servidor
      // (senão foi mudado por outro lugar, e o formatado daqui ficou desatualizado)
      setText(sameSet(raw.map(protectedTail), list) ? raw.join('\n') : list.join('\n'))
    }).catch(() => setNumbers(null))
  }, [])
  if (numbers === null) return null
  const save = async () => {
    setError('')
    try {
      const lines = text.split(/[\n,;]/).map((value) => value.trim()).filter(Boolean)
      const saved2 = await call('/api/protected-numbers', { numbers: lines })
      try { localStorage.setItem('checkauto-protected-raw', JSON.stringify(lines)) } catch { /* sem espaço */ }
      setNumbers(saved2); setSaved(true); setTimeout(() => setSaved(false), 2000)
    } catch (failure) { setError(failure.message) }
  }
  return <details className="panel-card contract-card protected-numbers">
    <summary>Números protegidos ({numbers.length}) — nunca são mexidos em nenhum grupo</summary>
    <p className="hint">Um número por linha, do jeito que preferir (com DDI e DDD fica mais fácil de reconhecer depois). Use para o bot de consulta de cada grupo, sua equipe etc. Eles nunca são marcados, nunca perdem admin — nem pelos Admins automáticos, nem pelo Monitoramento de contratos.</p>
    <textarea rows={4} value={text} onChange={(event) => setText(event.target.value)} placeholder={'+55 11 99999-0000\n+55 11 98888-7777'} />
    {error && <p className="error">{error}</p>}
    <div className="modal-actions"><button className="button primary" onClick={save}><Check size={16} /> {saved ? 'Salvo ✔' : 'Salvar'}</button></div>
  </details>
}

export function AdminSync() {
  const [info, setInfo] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => { try { setInfo(await call('/api/admin-sync')) } catch { setInfo(null) } }, [])
  useEffect(() => { load(); const timer = setInterval(load, 4000); return () => clearInterval(timer) }, [load])
  const act = async (path, body) => { setError(''); try { setInfo(await call(path, body)) } catch (failure) { setError(failure.message) } }
  if (!info) return <div className="panel-card admin-sync"><h2>Admins automáticos</h2><p className="hint">Servidor offline. Rode <b>npm start</b>.</p></div>
  return <div className="panel-card admin-sync">
    <div className="admin-head">
      <div><h2>Admins automáticos</h2><p className="hint">Em todos os grupos monitorados: quem está em dia (mais de 3 dias para vencer) vira admin. Quem falta 3 dias ou menos, ou já venceu, perde o admin. Confere a cada 30 minutos. O número conectado precisa ser admin do grupo.</p></div>
      <div className="switch"><button type="button" role="switch" aria-checked={info.enabled} aria-label="Ligar ou desligar admins automáticos" className={`toggle ${info.enabled ? 'on' : ''}`} onClick={() => act('/api/admin-sync/config', { enabled: !info.enabled })}><i /></button><span>{info.enabled ? 'Ligado' : 'Desligado'}</span></div>
    </div>
    <div className="admin-actions">
      <button className="button ghost" disabled={info.running} onClick={() => act('/api/admin-sync/run', { dryRun: true })}>Simular (não altera nada)</button>
      <button className="button primary" disabled={info.running} onClick={() => window.confirm('Aplicar agora? Isso promove e remove admins nos grupos.') && act('/api/admin-sync/run', { dryRun: false })}>Sincronizar agora</button>
      <span className="hint">{info.running ? 'Rodando…' : info.lastRun ? `Última execução: ${new Date(info.lastRun).toLocaleString('pt-BR')}${info.dryRun ? ' (simulação)' : ''}` : 'Ainda não executou.'} · {info.clients} clientes e {info.groups} grupos no servidor</span>
    </div>
    {error && <p className="error">{error}</p>}
    {info.error && <p className="error">{info.error}</p>}
    {info.report.map((line) => <p key={line.group} className={line.warning ? 'error' : 'hint'}><b>{line.group}:</b> {line.warning || `${line.members} membros · ${line.promoted} promovidos · ${line.demoted} rebaixados${line.failed ? ` · ${line.failed} falhas` : ''}${line.expired.length ? ` · ${line.expired.length} vencidos ainda no grupo (${line.expired.slice(0, 5).join(', ')}${line.expired.length > 5 ? '…' : ''})` : ''}${line.unresolved ? ` · ${line.unresolved} sem número visível` : ''}`}</p>)}
    {info.log.length > 0 && <div className="send-log">{[...info.log].reverse().slice(0, 30).map((entry, index) => <div key={index} className={entry.error ? 'bad' : 'ok'}>{entry.dryRun ? '[simulação] ' : ''}{entry.name} {actionLabel[entry.action]} em {entry.group} ({entry.days} dias){entry.error && ` — ${entry.error}`}</div>)}</div>}
  </div>
}

const auditLabel = { expired: 'Vencido', notClient: 'Não é cliente', unresolved: 'Sem número visível', soon: 'Vence em breve', ok: 'Em dia', partner: 'Parceiro', staff: 'Equipe', owner: 'Dono do grupo' }
const auditFilters = [
  { id: 'problems', label: 'Precisam de atenção', test: (member) => ['expired', 'notClient', 'unresolved'].includes(member.status) },
  { id: 'expired', label: 'Vencidos', test: (member) => member.status === 'expired' },
  { id: 'notClient', label: 'Não clientes', test: (member) => member.status === 'notClient' },
  { id: 'soon', label: 'Vencem em breve', test: (member) => member.status === 'soon' },
  { id: 'ok', label: 'Em dia', test: (member) => member.status === 'ok' },
  { id: 'all', label: 'Todos', test: () => true },
]
const phoneText = (phone) => phone ? (/^55\d{10,11}$/.test(phone) ? `+55 ${phone.slice(2, 4)} ${phone.slice(4, -4)}-${phone.slice(-4)}` : `+${phone}`) : '(oculto)'
const dueText = (member) => member.due ? `${new Date(`${member.due}T12:00:00`).toLocaleDateString('pt-BR')} · ${daysText(member.days)}` : '—'

// Sugere a mensagem certa para cada situação; para quem não é cliente, depende do tipo do grupo (placa, sawney…)
const suggestTemplate = (member, groupName) => {
  const name = String(groupName).toLowerCase()
  if (member.status === 'notClient') return /placa/.test(name) ? 'nc-placa' : /painel/.test(name) ? 'nc-painel' : /sawney/.test(name) ? 'nc-sawney' : 'nc-aviso'
  return { expired: 'vencido', soon: 'vencimento', ok: 'aviso' }[member.status] || 'aviso'
}

// Transforma quem aparece na lista do grupo em um "cliente" que o formulário de envio entende
const memberAsClient = (member, plans) => {
  const kind = /placa/i.test(member.group) ? 'placa' : /painel/i.test(member.group) ? 'painel' : 'sawney'
  const plan = plans.find((item) => (kind === 'placa' ? item.name.toLowerCase().includes('placa') : kind === 'painel' ? item.name === 'Painel' : item.name === 'Sawney'))
  return { name: member.name || member.pushName || '', phone: member.phone, group: member.group, plan: member.plan || plan?.name || '', value: (plans.find((item) => item.name === member.plan) || plan)?.value, due: member.due || null, id: `${member.phone}@s.whatsapp.net` }
}

export function GroupAudit({ clients, groups, audit, setAudit, selected, setSelected, plans = [], onMessage }) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('problems')
  const [search, setSearch] = useState('')
  const [copied, setCopied] = useState(false)
  const test = auditFilters.find((item) => item.id === filter).test

  const run = async () => {
    setLoading(true); setError('')
    try { setAudit(await call('/api/groups/audit', { clients: clients.map(({ id, name, phone, due, plan }) => ({ id, name, phone, due, plan })), groups: groups.map(({ id, name, identifier, state }) => ({ id, name, identifier, state })) })) }
    catch (failure) { setError(failure.message) } finally { setLoading(false) }
  }

  const readable = (audit?.groups || []).filter((group) => !group.error)
  const scope = selected ? readable.filter((group) => group.group === selected) : readable
  const everyone = scope.flatMap((group) => group.members.map((member) => ({ ...member, group: group.group })))
  const query = search.trim().toLowerCase()
  const matches = (member) => !query || `${member.phone} ${member.name || ''}`.toLowerCase().includes(query)
  const rows = everyone.filter((member) => test(member) && matches(member))
  const countOf = (item) => everyone.filter(item.test).length

  const toLines = (list) => list.map((member) => [member.group, phoneText(member.phone), member.name || '', auditLabel[member.status], member.due ? new Date(`${member.due}T12:00:00`).toLocaleDateString('pt-BR') : '', member.admin ? 'admin' : ''])
  const copy = async () => { try { await navigator.clipboard.writeText(toLines(rows).map((row) => row.filter(Boolean).join(' | ')).join('\n')); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setError('Não consegui copiar. Use a planilha.') } }
  const download = () => {
    const csv = '﻿' + [['Grupo', 'Número', 'Cliente', 'Situação', 'Vencimento', 'Admin'], ...toLines(everyone)].map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(';')).join('\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    link.download = `grupos-${new Date().toLocaleDateString('sv-SE')}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return <section className="panel-card audit-card" id="auditoria">
    <div className="audit-head">
      <div><h2>Quem está em cada grupo</h2><p className="hint">{audit ? `Lista gerada em ${new Date(audit.at).toLocaleString('pt-BR')}. Só informa, não remove ninguém.` : 'Lê os membros de todos os grupos agora e cruza com seus clientes. Só informa, não remove ninguém.'}</p></div>
      <button className="button primary" disabled={loading} onClick={run}>{loading ? 'Lendo os grupos…' : audit ? 'Atualizar lista' : 'Gerar lista atualizada'}</button>
    </div>
    {error && <p className="error">{error}</p>}
    {(audit?.groups || []).filter((group) => group.error).map((group) => <p key={group.group} className="error"><b>{group.group}:</b> {group.error}</p>)}

    {audit && readable.length > 0 && <>
      <div className="audit-tabs">
        <button className={`tab ${!selected ? 'active' : ''}`} onClick={() => setSelected('')}>Todos os grupos</button>
        {readable.map((group) => { const problems = group.counts.expired + group.counts.notClient; return <button key={group.group} className={`tab ${selected === group.group ? 'active' : ''}`} onClick={() => setSelected(group.group)}>{group.group}{problems > 0 && <em>{problems}</em>}</button> })}
      </div>
      <div className="audit-tools">
        <div className="segmented">{auditFilters.map((item) => <button key={item.id} className={filter === item.id ? 'active' : ''} onClick={() => setFilter(item.id)}>{item.label} <small>{countOf(item)}</small></button>)}</div>
        <div className="audit-search"><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar número ou nome…" /></div>
        <div className="audit-buttons"><button className="button ghost" onClick={copy}>{copied ? 'Copiado ✔' : 'Copiar lista'}</button><button className="button ghost" onClick={download}>Planilha CSV</button></div>
      </div>
      {rows.length === 0 ? <div className="audit-empty">{filter === 'problems' && !query ? '🎉 Nenhum vencido nem não cliente nesta seleção.' : 'Ninguém encontrado com esse filtro.'}</div>
        : <div className="audit-scroll"><table className="audit-table"><thead><tr><th>Número</th><th>Cliente</th><th>Situação</th><th>Vencimento</th>{!selected && <th>Grupo</th>}<th /><th /></tr></thead><tbody>{rows.map((member, index) => <tr key={index}><td className="mono">{phoneText(member.phone)}</td><td>{member.name || <span className="muted">—</span>}</td><td><span className={`tag ${member.status}`}>{auditLabel[member.status]}</span></td><td>{dueText(member)}</td>{!selected && <td className="muted">{member.group}</td>}<td>{member.admin && <span className="tag admin">admin</span>}</td><td className="row-action"><button type="button" className="send-btn" disabled={!member.phone || member.status === 'staff'} title={member.status === 'staff' ? 'Número protegido — o sistema não manda mensagem para ele' : member.phone ? 'Enviar mensagem' : 'Número oculto pelo WhatsApp'} onClick={() => onMessage(memberAsClient(member, plans), suggestTemplate(member, member.group), member.status === 'notClient' ? 'notClient' : 'client')}><Send size={13} /> Enviar</button></td></tr>)}</tbody></table></div>}
      <p className="hint">{rows.length} de {everyone.length} pessoas · a planilha CSV leva todos, não só o filtro atual.</p>
    </>}
  </section>
}

export function TemplatesForm({ templates, save, close }) {
  const [list, setList] = useState(templates)
  const update = (id, patch) => setList((items) => items.map((item) => item.id === id ? { ...item, ...patch } : item))
  const preview = useMemo(() => ({ name: 'João da Silva', plan: 'Sawney', value: 15, due: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) }), [])
  return <div className="message-form">
    <small className="hint">Variáveis: {'{nome} {plano} {valor} {vencimento} {dias} {grupo} {valor_sawney} {valor_placa} {valor_painel}'}. Use *texto* para negrito.</small>
    <div className="template-list">{list.map((item) => <div className="template-item" key={item.id}>
      <div className="template-head"><input value={item.name} onChange={(event) => update(item.id, { name: event.target.value })} /><button type="button" className="icon-button" title="Remover" onClick={() => setList((items) => items.filter((entry) => entry.id !== item.id))}><X size={16} /></button></div>
      <textarea rows={4} value={item.text} onChange={(event) => update(item.id, { text: event.target.value })} />
      <small className="hint">Prévia: {fillTemplate(item.text, preview)}</small>
    </div>)}</div>
    <div className="modal-actions">
      <button type="button" className="button ghost" onClick={() => setList((items) => [...items, { id: `t${Date.now()}`, name: 'Nova mensagem', text: 'Olá, {nome}! ' }])}>Nova mensagem</button>
      <button type="button" className="button ghost" onClick={() => window.confirm('Restaurar as mensagens padrão?') && setList(defaultTemplates)}>Restaurar padrão</button>
      <button type="button" className="button primary" disabled={!list.length} onClick={() => { save(list); close() }}><Check size={16} /> Salvar</button>
    </div>
  </div>
}
