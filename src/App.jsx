import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bot, History, Megaphone, Moon, Sun, Pencil, Activity, ArrowUpRight, Banknote, Check, ChevronDown, CircleDollarSign, CloudDownload, RotateCw, Clock3, FileImage, Filter, LayoutDashboard, Menu, MessageCircle, MoreHorizontal, PanelsTopLeft, Plus, Search, ShieldCheck, Users, X } from 'lucide-react'
import { Activity as ActivityLog } from './Activity.jsx'
import { Broadcast } from './Broadcast.jsx'
import { BotEditor } from './BotEditor.jsx'
import { Groups } from './Groups.jsx'
import { ackPayment, call, jidOf, fetchBalance, fetchCashouts, fetchConfirmed, fetchState, setPlanPrices, fetchGroupInfo, isProtectedPhone, pushState, requestCashout, toDigits, BulkForm, GroupPresence, PromotionWatch, RenewalRequests, SendForm, TemplatesForm, WhatsAppChip, WhatsAppPanel, loadTemplates, useProtectedNumbers, useWhatsApp } from './Messaging.jsx'
import { ContactImport } from './ContactImport.jsx'
import { hasDateAndEmoji, parseContactFile, parseContactName } from './contactImport.js'
import './styles.css'

// Os valores já incluem o R$1 a mais cobrado em cima do plano "de tabela" (15/30/100 -> 16/31/101).
const defaultPlans = [
  { name: 'Sawney', type: '🔍', value: 16, panel: 'Consulta completa' },
  { name: 'Placa', type: '🏷️', value: 16, panel: 'Consulta placa' },
  { name: 'Sawney + Placa', type: '🚗', value: 31, panel: 'Consulta completa + placa' },
  { name: 'Painel', type: '💎', value: 101, panel: 'Painel' },
]
// Parceiro (🅿️): não paga mensalidade, fica fora do menu de renovação, das cobranças e dos avisos de vencimento
const partnerPlan = { name: 'Parceiro', type: '🅿️', value: 0, panel: 'Parceiro' }
const planByType = (list, type) => type === partnerPlan.type ? partnerPlan : list.find((plan) => plan.type === type)
const planByName = (list, name) => name === partnerPlan.name ? partnerPlan : list.find((plan) => plan.name === name) || list[0]
const mergePlans = (savedPlans) => {
  const byName = new Map(savedPlans.map((plan) => [plan.name, plan]))
  const defaults = defaultPlans.map((plan) => ({ ...plan, ...byName.get(plan.name) }))
  const custom = savedPlans.filter((plan) => !defaultPlans.some((item) => item.name === plan.name))
  return [...defaults, ...custom]
}
const loadPlans = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('checkauto-plans') || 'null')
    if (Array.isArray(saved)) return mergePlans(saved)
    if (saved && typeof saved === 'object') return defaultPlans.map((plan) => ({ ...plan, ...(Number(saved[plan.name]) >= 0 && saved[plan.name] !== undefined ? { value: Number(saved[plan.name]) } : {}) }))
    return defaultPlans
  } catch { return defaultPlans }
}

const seedClients = [
  { id: 1, name: 'Kamilly', phone: '55 19 98723-8634', group: 'Grupo comum Sawney', type: '🔍', plan: 'Sawney', value: 15, due: '2026-10-21', status: 'active', panel: 'Consulta completa' },
  { id: 2, name: 'Da Gama', phone: '55 41 99620-6271', group: 'Grupo de placas', type: '🚗', plan: 'Sawney + Placa', value: 30, due: '2026-10-20', status: 'active', panel: 'Consulta completa + placa' },
  { id: 3, name: 'Marcos Vinícius', phone: '55 11 99831-4402', group: 'Grupo comum Sawney', type: '🔍', plan: 'Sawney', value: 15, due: '2026-10-01', status: 'warning', panel: 'Consulta completa' },
  { id: 4, name: 'Ana Clara', phone: '55 31 98877-2100', group: 'Bot Snoop', type: '🚗', plan: 'Sawney + Placa', value: 30, due: '2026-09-27', status: 'danger', panel: 'Consulta completa + placa' },
]
const seedPanels = [{ id: 1, name: 'Consulta completa', keyword: 'consultar', message: 'Olá, {nome}! Seu acesso ao painel completo está liberado: {link}', clients: 18, color: 'mint' }, { id: 2, name: 'Consulta placa', keyword: 'placa', message: 'Olá, {nome}! Aqui está seu acesso para consultar placas: {link}', clients: 12, color: 'blue' }]
const seedGroups = [{ id: 1, name: 'Grupo comum Sawney', identifier: '5511999990000-123@g.us', clients: 20, state: 'Monitorando', dot: 'green' }, { id: 2, name: 'Grupo de placas', identifier: '5511999990000-456@g.us', clients: 8, state: 'Monitorando', dot: 'green' }, { id: 3, name: 'Bot Snoop', identifier: '5511999990000-789@g.us', clients: 2, state: 'Pausado', dot: 'yellow' }]
// "Grupo Premium" virou "Bot Snoop" — corrige sozinho quem ainda estiver com o nome antigo (grupo em si e
// o campo Grupos de cada cliente), tanto no que já está salvo no navegador quanto no que vem do servidor.
const renameLegacyGroups = (list) => list.map((group) => group.name === 'Grupo Premium' ? { ...group, name: 'Bot Snoop' } : group)
const renameLegacyClientGroups = (list) => list.map((client) => !client.group?.includes('Grupo Premium') ? client : { ...client, group: client.group.split(',').map((item) => item.trim() === 'Grupo Premium' ? 'Bot Snoop' : item.trim()).filter(Boolean).join(', ') })
const money = (value) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value)
// Comprovantes de Pix confirmado (renovação automática) guardam o valor dentro do texto e a data em pt-BR;
// comprovantes vindos de importação de backup são só um link/texto solto, sem valor nem data — esses não entram na conta.
const receiptAmount = (receipt) => { const match = String(receipt?.link || '').match(/R\$\s*([\d.,]+)/); return match ? Number(match[1].replace(/\./g, '').replace(',', '.')) || 0 : 0 }
const receiptMonth = (receipt) => { const match = String(receipt?.data || '').match(/^\d{2}\/(\d{2})\/(\d{4})/); return match ? `${match[2]}-${match[1]}` : null }
const monthLabel = (date = new Date()) => new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(date)
// Soma o que já entrou (Pix confirmado) no mês atual, olhando os comprovantes de todos os clientes — recalcula sozinho todo mês
const monthlyReceived = (clients, monthKey = new Date().toISOString().slice(0, 7)) => {
  const receipts = clients.flatMap((client) => client.receipts || []).filter((receipt) => typeof receipt === 'object' && receiptMonth(receipt) === monthKey)
  return { total: receipts.reduce((sum, receipt) => sum + receiptAmount(receipt), 0), count: receipts.length }
}
const dateLabel = (date) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).format(new Date(`${date}T12:00:00`)).replace('.', '')

const clientStatus = (due, plan) => { if (plan === 'Parceiro') return 'active'; const days = Math.floor((new Date(`${due}T12:00:00`) - Date.now()) / 86400000); return days < 0 ? 'danger' : days <= 10 ? 'warning' : 'active' }
const normalizePhone = (input) => { const digits = toDigits(input); return String(input).endsWith('@g.us') ? String(input) : phoneLabel(digits) }
const addDays = (date, days) => { const next = new Date(`${date}T12:00:00`); next.setDate(next.getDate() + days); return next.toISOString().slice(0, 10) }
const daysBetween = (date) => Math.round((new Date(`${date}T12:00:00`) - new Date().setHours(12, 0, 0, 0)) / 86400000)
const todayISO = () => new Date().toLocaleDateString('sv-SE')
const phoneLabel = (digits) => /^55\d{10,11}$/.test(digits) ? `55 ${digits.slice(2, 4)} ${digits.slice(4, -4)}-${digits.slice(-4)}` : digits
const fromBackup = (item, plans) => {
  const due = String(item.vencimento || '').slice(0, 10)
  const isGroup = item.number.endsWith('@g.us')
  const digits = item.number.split('@')[0]
  const rawType = String(item.type || '').trim()
  const icon = rawType.split(/\s+/)[0]
  const type = !icon || /\d/.test(icon) ? '🔍' : icon
  const cleanName = String(item.nome || '').replace(/\uFFFD|[\u200B-\u200F]|\uFE0E|\uFE0F/g, '').replace(/\s+/g, ' ').trim()
  const name = cleanName && cleanName.toLowerCase() !== 'sem nome' && !/^[\d\s/.-]*$/.test(cleanName) ? cleanName : isGroup ? digits : phoneLabel(digits)
  const priceText = `${rawType} ${item.nome || ''}`.match(/R\$\s*(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*R?\$/i)
  const known = planByType(plans, type)
  const value = Number(String(item.valor ?? item.value ?? item.preco ?? (priceText ? priceText[1] || priceText[2] : known?.value || 0)).replace(',', '.')) || 0
  const plan = rawType.includes('Premium') ? 'Premium Vitalício' : known ? known.name : `Plano ${type}`
  return { id: item.number, name, phone: isGroup ? item.number : phoneLabel(digits), group: isGroup ? item.number : 'Privado', type, plan, value, due, status: clientStatus(due, plan), panel: known?.panel || 'Consulta completa', receipts: [...(item.comprovantes || []), ...(item.receiptsHistory || [])] }
}

const isDatePattern = (value) => /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(String(value || '').trim())
const toISODate = (value) => { const match = String(value || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : null }

// Formato "recebimentosPorMes.json": não é uma lista de clientes, é um histórico de pagamentos por ano/mês.
// O estado atual (vencimento, plano, valor) usa o pagamento mais recente de cada id, mas TODO pagamento vira
// um recibo no histórico (receiptsHistory) — é isso que alimenta o "Recebido este mês" na Visão geral.
// Algumas linhas vieram com pacote/vencimento trocados; identifica qual dos dois é a data pelo formato.
const flattenRecebimentos = (data) => {
  const byId = new Map()
  for (const year of Object.values(data)) {
    if (!year || typeof year !== 'object') continue
    for (const month of Object.values(year)) {
      if (!Array.isArray(month)) continue
      for (const entry of month) {
        if (!entry?.id) continue
        const dueRaw = isDatePattern(entry.vencimento) ? entry.vencimento : isDatePattern(entry.pacote) ? entry.pacote : null
        const due = toISODate(dueRaw)
        if (!due) continue
        const type = isDatePattern(entry.pacote) ? entry.vencimento : entry.pacote
        const at = Date.parse(entry.data) || 0
        const valor = Number(entry.valor) || 0
        if (!byId.has(entry.id)) byId.set(entry.id, { at: -1, number: entry.id, vencimento: due, type, valor: 0, comprovantes: [], receiptsHistory: [] })
        const current = byId.get(entry.id)
        if (valor > 0 && at) current.receiptsHistory.push({ link: `Pix ${money(valor)}${entry.comprovantes ? ` · ${entry.comprovantes}` : ''}`, data: new Date(at).toLocaleString('pt-BR') })
        if (at >= current.at) Object.assign(current, { at, vencimento: due, type, valor, comprovantes: entry.comprovantes ? [entry.comprovantes] : [] })
      }
    }
  }
  return [...byId.values()]
}

// Junta clientes duplicados: mesmo número de telefone, mas com JIDs em formatos diferentes (com/sem o 9º
// dígito do celular, com/sem "55" na frente) contavam como pessoas distintas. Fica com o vencimento mais
// recente de cada grupo e aproveita nome/grupo/comprovantes do que tiver mais informação.
const digitsTail = (value) => toDigits(value).slice(-8)
const dedupeClients = (list) => {
  const groups = new Map()
  let anon = 0
  for (const client of list) {
    const raw = String(client.phone || client.id || '')
    const isGroup = raw.endsWith('@g.us')
    const key = isGroup ? raw : digitsTail(raw)
    const safeKey = !isGroup && key.length < 8 ? `sem-telefone-${anon++}` : key
    if (!groups.has(safeKey)) groups.set(safeKey, [])
    groups.get(safeKey).push(client)
  }
  return [...groups.values()].map((items) => {
    if (items.length === 1) return items[0]
    const winner = items.reduce((best, item) => (!best || String(item.due || '') > String(best.due || '') ? item : best), null)
    const name = items.find((item) => item.name && !/^[\d\s()+.-]*$/.test(item.name))?.name || winner.name
    const group = items.find((item) => item.group && item.group !== 'Privado')?.group || winner.group
    const receipts = [...new Map(items.flatMap((item) => item.receipts || []).map((receipt) => [`${receipt.link}-${receipt.data}`, receipt])).values()]
    return { ...winner, name, group, receipts }
  })
}

function App() {
  const viewLabel = { 'Visão geral': 'Início', 'Cobranças & Pix': 'Cobranças e Pix', 'Registro de atividades': 'Registro de atividades', 'Divulgação de grupos': 'Divulgação em grupos' }
const views = ['Visão geral', 'Clientes', 'Meus painéis', 'Grupos monitorados', 'Divulgação de grupos', 'Respostas automáticas', 'Cobranças & Pix', 'Comprovantes', 'Registro de atividades']
  const [view, setView] = useState(() => { const hash = decodeURIComponent(window.location.hash.slice(1)); return views.includes(hash) ? hash : 'Visão geral' })
  const [theme, setTheme] = useState(() => { const forced = new URLSearchParams(window.location.search).get('theme'); if (forced) return forced; try { const saved = localStorage.getItem('checkauto-theme'); if (saved) return saved } catch { /* sem storage */ } return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' })
  const [audit, setAudit] = useState(() => { try { return JSON.parse(localStorage.getItem('checkauto-audit') || 'null') } catch { return null } })
  const [clients, setClients] = useState(() => dedupeClients(renameLegacyClientGroups(JSON.parse(localStorage.getItem('checkauto-clients') || 'null') || seedClients)))
  const [plans, setPlans] = useState(loadPlans)
  const [templates, setTemplates] = useState(loadTemplates)
  const [sendTo, setSendTo] = useState(null)
  const [sendOptions, setSendOptions] = useState({})
  const [editing, setEditing] = useState(null)
  const wa = useWhatsApp()
  const protectedNumbers = useProtectedNumbers()
  const [panels, setPanels] = useState(() => { try { return JSON.parse(localStorage.getItem('checkauto-panels') || 'null') || seedPanels } catch { return seedPanels } })
  const [groups, setGroups] = useState(() => { try { return renameLegacyGroups(JSON.parse(localStorage.getItem('checkauto-groups') || 'null') || seedGroups) } catch { return seedGroups } })
  const [editingGroup, setEditingGroup] = useState(null)
  const [editingPanel, setEditingPanel] = useState(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState({ status: '', plan: '' })
  const [modal, setModal] = useState(null)
  const [contactReview, setContactReview] = useState(null)
  const [loadingContacts, setLoadingContacts] = useState(false)
  const [updating, setUpdating] = useState(false)
  const updatingRef = useRef(false)
  const [toast, setToast] = useState('')
  const [watch, setWatch] = useState(null)
  // Recebido no mês: vem do servidor (Pix confirmados), não dos comprovantes guardados no navegador
  const [received, setReceived] = useState(null)
  useEffect(() => {
    let alive = true
    const load = () => call('/api/payments/received').then((data) => { if (alive) setReceived(data) }).catch(() => {})
    load()
    const timer = setInterval(load, 15000)
    return () => { alive = false; clearInterval(timer) }
  }, [])
  useEffect(() => setPlanPrices(plans), [plans])
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('checkauto-theme', theme) } catch { /* sem storage */ } }, [theme])
  useEffect(() => { try { localStorage.setItem('checkauto-audit', JSON.stringify(audit)) } catch { /* sem espaço */ } }, [audit])
  useEffect(() => localStorage.setItem('checkauto-clients', JSON.stringify(clients)), [clients])
  useEffect(() => localStorage.setItem('checkauto-plans', JSON.stringify(plans)), [plans])
  useEffect(() => localStorage.setItem('checkauto-templates', JSON.stringify(templates)), [templates])
  useEffect(() => localStorage.setItem('checkauto-groups', JSON.stringify(groups)), [groups])
  useEffect(() => localStorage.setItem('checkauto-panels', JSON.stringify(panels)), [panels])
  // O servidor guarda a cópia de verdade de clientes, grupos, planos e mensagens (não só o navegador) —
  // assim os dados não somem se você abrir de outro navegador, aba anônima ou endereço (ex.: pelo IP).
  const loadedFromServer = useRef(false)
  useEffect(() => {
    fetchState().then((server) => {
      loadedFromServer.current = true
      if (server.clients?.length) setClients(dedupeClients(renameLegacyClientGroups(server.clients)))
      if (server.groups?.length) setGroups(renameLegacyGroups(server.groups))
      if (server.plans?.length) setPlans(mergePlans(server.plans))
      if (server.templates?.length) setTemplates(server.templates)
      if (server.panels?.length) setPanels(server.panels)
    }).catch(() => { loadedFromServer.current = true })
  }, [])
  useEffect(() => {
    if (!loadedFromServer.current) return // espera carregar do servidor antes de mandar de volta, pra não sobrescrever com o que veio da seed local
    const timer = setTimeout(() => pushState({ clients, groups, plans, templates, panels }).catch(() => {}), 1000)
    return () => clearTimeout(timer)
  }, [clients, groups, plans, templates, panels])
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 2800); return () => clearTimeout(timer) }, [toast])
  const filtered = useMemo(() => clients.filter((item) => `${item.name} ${item.phone} ${item.group}`.toLowerCase().includes(query.toLowerCase()) && (!filters.status || clientStatus(item.due, item.plan) === filters.status) && (!filters.plan || item.plan === filters.plan)), [clients, query, filters])
  // O cliente pode estar em mais de um grupo ao mesmo tempo (ex.: plano Sawney + Placa dá acesso a 2 grupos) —
  // os grupos marcados vêm todos com name="group" e ficam juntos, separados por vírgula.
  const groupsOf = (form) => form.getAll('group').join(', ') || 'Privado'
  // Parceiro não tem campo de valor/vencimento no formulário (fica oculto), então o FormData vem sem eles —
  // aqui cai pro sentinel de "sem vencimento" (data bem no futuro, como já é feito pros planos vitalícios).
  const dueOf = (form) => form.get('due') || '2099-12-31'
  // Indicação: quem indica um cliente novo ganha +1 mês (30 dias, como nas renovações) no plano atual. Só conta uma vez por cliente indicado.
  const creditReferral = (list, referrerId, referredName) => list.map((client) => String(client.id) === String(referrerId) && client.plan !== 'Parceiro' ? { ...client, due: addDays(client.due, 30), status: clientStatus(addDays(client.due, 30), client.plan), referrals: [...(client.referrals || []), { name: referredName, at: todayISO() }] } : client)
  const saveClient = (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const referrer = form.get('referredBy') || ''; const dupTail = toDigits(form.get('phone')).slice(-8); const dup = dupTail.length === 8 && clients.find((item) => !String(item.phone).endsWith('@g.us') && toDigits(item.phone).slice(-8) === dupTail); if (dup && !window.confirm(`Este número já está cadastrado como ${dup.name} (${dup.plan}). Cadastrar de novo cria um cliente repetido — o ideal é editar o existente. Cadastrar mesmo assim?`)) return; setClients((list) => [{ id: Date.now(), ...(referrer && { referredBy: referrer }), name: form.get('name'), phone: normalizePhone(form.get('phone')), group: groupsOf(form), type: planByName(plans, form.get('plan')).type, plan: form.get('plan'), value: Number(form.get('value')), due: dueOf(form), status: clientStatus(dueOf(form), form.get('plan')), panel: planByName(plans, form.get('plan')).panel }, ...(referrer ? creditReferral(list, referrer, form.get('name')) : list)]); setModal(null); setWatch({ name: form.get('name'), phone: normalizePhone(form.get('phone')) }); if (form.get('sendInvite') && form.get('plan') !== 'Parceiro') call('/api/clients/invite', { phone: toDigits(form.get('phone')), name: form.get('name'), plan: form.get('plan') }).catch(() => {}); setToast(referrer ? 'Cliente cadastrado — quem indicou ganhou +1 mês' : 'Cliente cadastrado com sucesso') }
  const updateClient = (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const known = planByName(plans, form.get('plan')).name === form.get('plan') ? planByName(plans, form.get('plan')) : null
    const referrer = !editing.referredBy && form.get('referredBy') || ''
    setClients((list) => (referrer ? creditReferral(list, referrer, form.get('name')) : list).map((client) => client.id === editing.id ? { ...client, ...(referrer && { referredBy: referrer }), name: form.get('name'), phone: normalizePhone(form.get('phone')), group: groupsOf(form), plan: form.get('plan'), type: known?.type || client.type, panel: known?.panel || client.panel, value: Number(form.get('value')), due: dueOf(form), status: clientStatus(dueOf(form), form.get('plan')) } : client))
    setModal(null)
    setWatch({ name: form.get('name'), phone: normalizePhone(form.get('phone')) })
    setToast(referrer ? 'Dados atualizados — quem indicou ganhou +1 mês' : 'Dados do cliente atualizados')
  }
  const removeClient = () => { if (!window.confirm(`Excluir ${editing.name}? Essa ação não pode ser desfeita.`)) return; setClients((list) => list.filter((client) => client.id !== editing.id)); setModal(null); setToast('Cliente excluído') }
  const savePanel = (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); setPanels((list) => [...list, { id: Date.now(), name: form.get('name'), keyword: form.get('keyword'), message: form.get('message'), clients: 0, color: 'orange' }]); setModal(null); setToast('Painel adicionado ao catálogo') }
  const updatePanel = (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); setPanels((list) => list.map((panel) => panel.id === editingPanel.id ? { ...panel, name: form.get('name'), keyword: form.get('keyword'), message: form.get('message') } : panel)); setModal(null); setToast('Painel atualizado') }
  const removePanel = () => { if (!window.confirm(`Excluir o painel "${editingPanel.name}"? Essa ação não pode ser desfeita.`)) return; setPanels((list) => list.filter((panel) => panel.id !== editingPanel.id)); setModal(null); setToast('Painel excluído') }
  const saveGroup = (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); setGroups((list) => [...list, { id: Date.now(), name: form.get('name'), identifier: form.get('identifier'), clients: 0, state: 'Monitorando', dot: 'green' }]); setModal(null); setToast('Grupo incluído no monitoramento') }
  const importClients = async (file) => {
    try {
      const data = JSON.parse(await file.text())
      // Aceita tanto o formato de lista de clientes quanto o de histórico de pagamentos por ano/mês (recebimentosPorMes.json)
      const records = Array.isArray(data) ? data : data && typeof data === 'object' ? flattenRecebimentos(data) : null
      if (!records) throw new Error('O JSON precisa ser uma lista de clientes ou um histórico de pagamentos por mês.')
      const incoming = records.filter((item) => item?.number && item?.vencimento).map((item) => fromBackup(item, plans))
      setClients((list) => dedupeClients([...list, ...incoming]))
      setToast(`${incoming.length} clientes no arquivo (duplicados pelo número são unificados automaticamente)`)
    } catch (error) { setToast(`Falha ao importar: ${error.message}`) }
  }
  const reviewContacts = (contacts, source) => {
    const eligible = contacts.filter((contact) => hasDateAndEmoji(contact.sourceName || contact.name)).map((contact) => ({
      ...contact,
      ...parseContactName(contact.sourceName || contact.name, plans),
      phone: contact.phone,
    }))
    if (!eligible.length) { setToast('Nenhum contato com data válida, emoji e telefone foi encontrado.'); return }
    setContactReview({ contacts: eligible, source })
    setModal('contacts')
  }
  const importSavedContacts = async () => {
    setLoadingContacts(true)
    try {
      const data = await call('/api/contacts')
      reviewContacts(data.contacts || [], 'Contatos reconhecidos pelo WhatsApp')
      if (!data.contacts?.length) setToast(data.message || 'Nenhum contato reconhecido ainda. Exporte sua agenda em .vcf ou .csv e importe o arquivo.')
    } catch (error) { setToast(`Não foi possível buscar contatos: ${error.message}`) }
    finally { setLoadingContacts(false) }
  }
  const importContactFile = async (file) => {
    try {
      const contacts = parseContactFile(await file.text(), file.name, plans)
      reviewContacts(contacts, file.name)
    } catch (error) { setToast(`Falha ao ler contatos: ${error.message}`) }
  }
  const saveReviewedContact = (client) => {
    setClients((list) => [...list, client])
  }
  const savePlans = (next, applyAll) => {
    setPlans(next)
    if (applyAll) setClients((list) => list.map((client) => { const plan = next.find((item) => item.name === client.plan); return plan ? { ...client, value: plan.value } : client }))
    setModal(null)
    setToast('Valores dos planos atualizados')
  }
  const updateGroup = (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const paused = form.get('paused') === 'on'
    setGroups((list) => list.map((group) => group.id === editingGroup.id ? { ...group, name: form.get('name'), identifier: form.get('identifier'), state: paused ? 'Pausado' : 'Monitorando', dot: paused ? 'yellow' : 'green' } : group))
    setModal(null)
    setToast('Grupo atualizado')
  }
  const removeGroup = () => { if (!window.confirm(`Remover o grupo "${editingGroup.name}" do monitoramento?`)) return; setGroups((list) => list.filter((group) => group.id !== editingGroup.id)); setModal(null); setToast('Grupo removido') }
  const clearGroups = () => { if (!window.confirm('Remover TODOS os grupos da lista?')) return; setGroups([]); setToast('Lista de grupos limpa') }
  // Pix confirmado: renova (meses comprados) x 30 dias a partir do maior entre hoje e o vencimento atual (vitalício não muda)
  const renewRef = useRef(null)
  useEffect(() => {
    renewRef.current = (pay) => {
      const digits = toDigits(pay.phone || '')
      const tail = digits.length >= 10 ? digits.slice(-8) : null
      const found = tail && clients.find((item) => toDigits(item.phone).slice(-8) === tail)
      const months = Math.max(1, Number(pay.months) || 1)
      const receipt = { link: `Pix ${money(pay.amount)}${months > 1 ? ` (${months} meses)` : ''} · ${pay.idTransaction}`, data: new Date(pay.paidAt).toLocaleString('pt-BR') }
      if (found) {
        if ((found.receipts || []).some((item) => String(item.link).includes(pay.idTransaction))) return
        const base = found.due > todayISO() ? found.due : todayISO()
        const due = daysBetween(base) > 400 ? found.due : addDays(base, 30 * months)
        const chosen = plans.find((item) => item.name === pay.plan)
        // client.value é o valor MENSAL do plano, não o total pago (que pode ser de vários meses)
        setClients((list) => list.map((client) => client.id === found.id ? { ...client, ...(chosen && { plan: chosen.name, type: chosen.type, panel: chosen.panel, value: perMonth(pay.amount, months) || (chosen.name === client.plan && Number(client.value) > 0 ? client.value : chosen.value) }), due, status: clientStatus(due), receipts: [...(client.receipts || []), receipt] } : client))
        setToast(`Pix de ${money(pay.amount)} confirmado — ${found.name} renovado até ${new Date(`${due}T12:00:00`).toLocaleDateString('pt-BR')}`)
      } else {
        const plan = plans.find((item) => item.name === pay.plan) || plans.find((item) => item.value === pay.amount) || plans[0]
        const due = addDays(todayISO(), 30 * months)
        setClients((list) => [{ id: pay.phone ? `${pay.phone}@s.whatsapp.net` : `pix-${pay.idTransaction}`, name: pay.name || 'Cliente', phone: pay.phone ? normalizePhone(pay.phone) : '', group: 'Privado', type: plan.type, plan: plan.name, value: plan.value, due, status: clientStatus(due), panel: plan.panel, receipts: [receipt] }, ...list])
        setToast(`Pix de ${money(pay.amount)} confirmado — ${pay.name || 'cliente'} cadastrado como novo`)
      }
    }
  })
  useEffect(() => {
    const check = async () => {
      try { for (const pay of await fetchConfirmed()) { renewRef.current(pay); await ackPayment(pay.idTransaction) } } catch { /* servidor offline */ }
    }
    check()
    const timer = setInterval(check, 10000)
    return () => clearInterval(timer)
  }, [])
  const sendToMember = (client, initialTemplate, focus) => { setSendTo(client); setSendOptions({ initialTemplate, focus }); setModal('send') }
  const toggleGroup = (group) => setGroups((list) => list.map((item) => item.id === group.id ? (item.state === 'Pausado' ? { ...item, state: 'Monitorando', dot: 'green' } : { ...item, state: 'Pausado', dot: 'yellow' }) : item))
  const receiptCount = received ? received.count : 0
  const go = (next) => { setView(next); setSidebarOpen(false) }
  const restartBot = async () => {
    if (!window.confirm('Reiniciar o bot agora? O WhatsApp fica fora do ar por alguns segundos.')) return
    try { await call('/api/restart', {}); setToast('Reiniciando o bot… a página recarrega em instantes'); setTimeout(() => window.location.reload(), 8000) } catch (error) { setToast(error.message) }
  }
  const updateSite = useCallback(async () => {
    if (updatingRef.current) return
    if (!window.confirm('Atualizar o site agora? Isso executa git pull e npm run build, depois reinicia o servidor.')) return
    const secret = window.prompt('Digite a chave UPDATE_SECRET configurada no servidor.')
    if (!secret) return
    updatingRef.current = true
    setUpdating(true)
    setToast('Baixando atualizações e compilando o site…')
    try {
      await call('/api/update', { secret })
      setToast('Atualização concluída. Recarregando o site…')
      setTimeout(() => window.location.reload(), 5000)
    } catch (error) { setToast(error.message) }
    finally { updatingRef.current = false; setUpdating(false) }
  }, [])
  useEffect(() => {
    const deployLink = document.querySelector('.deploy-button')
    if (!deployLink) return undefined
    const handleUpdate = (event) => { event.preventDefault(); void updateSite() }
    deployLink.addEventListener('click', handleUpdate)
    deployLink.title = 'Executa git pull e npm run build; exige UPDATE_SECRET.'
    deployLink.setAttribute('aria-disabled', String(updating))
    deployLink.style.opacity = updating ? '0.6' : ''
    return () => deployLink.removeEventListener('click', handleUpdate)
  }, [updateSite, updating])

  return <div className="app-shell">{sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}<aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}><div className="brand"><div className="brand-mark"><ShieldCheck size={21} /></div><div><strong>checkauto</strong><span>Painéis e cobrança</span></div></div><nav aria-label="Menu principal"><p className="nav-label">Principal</p><Nav icon={<LayoutDashboard size={19} />} label="Início" hint="Resumo do dia" active={view === 'Visão geral'} click={() => go('Visão geral')} /><Nav icon={<Users size={19} />} label="Clientes" hint="Cadastro, planos e vencimentos" count={clients.length} active={view === 'Clientes'} click={() => go('Clientes')} /><Nav icon={<CircleDollarSign size={19} />} label="Cobranças e Pix" hint="Gerar Pix e sacar saldo" active={view === 'Cobranças & Pix'} click={() => go('Cobranças & Pix')} /><p className="nav-label">Grupos e WhatsApp</p><Nav icon={<Activity size={19} />} label="Grupos monitorados" hint="Quem está em dia em cada grupo" active={view === 'Grupos monitorados'} click={() => go('Grupos monitorados')} /><Nav icon={<Megaphone size={19} />} label="Divulgação em grupos" hint="Enviar aviso para vários grupos" active={view === 'Divulgação de grupos'} click={() => go('Divulgação de grupos')} /><Nav icon={<Bot size={19} />} label="Respostas automáticas" hint="O que o robô responde" active={view === 'Respostas automáticas'} click={() => go('Respostas automáticas')} /><Nav icon={<PanelsTopLeft size={19} />} label="Meus painéis" hint="Palavras-chave e painéis" active={view === 'Meus painéis'} click={() => go('Meus painéis')} /><p className="nav-label">Registros</p><Nav icon={<FileImage size={19} />} label="Comprovantes" hint="Pagamentos Pix confirmados" count={receiptCount || undefined} active={view === 'Comprovantes'} click={() => go('Comprovantes')} /><Nav icon={<History size={19} />} label="Registro de atividades" hint="Tudo que acontece no sistema" active={view === 'Registro de atividades'} click={() => go('Registro de atividades')} /></nav><div className="sidebar-bottom"><div className="sidebar-status"><span>Conexão com o WhatsApp</span><WhatsAppChip wa={wa} onClick={() => { setModal('whatsapp'); setSidebarOpen(false) }} /></div><a className="button ghost deploy-button" href="https://github.com/RaySilvaJS/checkautovistorias-paineis-pv/actions/workflows/deploy.yml" target="_blank" rel="noopener noreferrer" title="Abre o deploy protegido no GitHub Actions"><CloudDownload size={16} /> Atualizar site</a><button className="button ghost" style={{ width: '100%', marginTop: 10 }} onClick={restartBot}><RotateCw size={16} /> Reiniciar o bot</button></div></aside><main className="main-content"><header className="topbar"><button className="mobile-menu icon-button" aria-label="Abrir menu" onClick={() => setSidebarOpen(true)}><Menu size={22} /></button><div className="breadcrumbs"><strong>{viewLabel[view] || view}</strong></div><div className="top-actions"><WhatsAppChip wa={wa} onClick={() => setModal('whatsapp')} /><button className="icon-button theme-toggle" title={theme === 'dark' ? 'Mudar para o tema claro' : 'Mudar para o tema escuro'} aria-label="Alternar tema claro e escuro" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}</button></div></header>{view === 'Visão geral' && <Overview clients={clients} groups={groups} wa={wa} received={received} setModal={setModal} go={go} />}{view === 'Clientes' && <Clients items={filtered} query={query} setQuery={setQuery} setModal={setModal} importClients={importClients} importSavedContacts={importSavedContacts} importContactFile={importContactFile} loadingContacts={loadingContacts} filters={filters} setFilters={setFilters} plans={plans} total={clients.length} protectedNumbers={protectedNumbers} sendMessage={(client) => { setSendTo(client); setModal('send') }} editClient={(client) => { setEditing(client); setModal('edit') }} />}{view === 'Meus painéis' && <Panels items={panels} setModal={setModal} editPanel={(panel) => { setEditingPanel(panel); setModal('editPanel') }} />}{view === 'Grupos monitorados' && <Groups items={groups} clients={clients} setModal={setModal} editGroup={(group) => { setEditingGroup(group); setModal('editGroup') }} clearGroups={clearGroups} toggleGroup={toggleGroup} plans={plans} sendMessage={sendToMember} audit={audit} setAudit={setAudit} wa={wa} setToast={setToast} />}{view === 'Divulgação de grupos' && <Broadcast wa={wa} />}{view === 'Respostas automáticas' && <BotEditor setToast={setToast} />}{view === 'Cobranças & Pix' && <Payments clients={clients} plans={plans} wa={wa} received={received} setToast={setToast} />}{view === 'Comprovantes' && <Receipts />}{view === 'Registro de atividades' && <ActivityLog />}</main>{modal && <Modal wide={['bulk', 'templates', 'plans', 'contacts'].includes(modal)} eyebrow={{ client: 'Cadastro', edit: 'Cadastro', send: 'Mensagem', bulk: 'Mensagens', templates: 'Mensagens', contacts: 'Importação', whatsapp: 'WhatsApp', plans: 'Planos', panel: 'Painel', editPanel: 'Painel' }[modal] || 'Grupo'} title={modal === 'client' ? 'Novo cliente' : modal === 'contacts' ? 'Revisar contatos' : modal === 'plans' ? 'Planos e valores' : modal === 'editGroup' ? 'Editar grupo' : modal === 'edit' ? 'Editar cliente' : modal === 'send' ? `Mensagem para ${sendTo?.name || sendTo?.phone}` : modal === 'bulk' ? 'Enviar em massa' : modal === 'templates' ? 'Mensagens prontas' : modal === 'whatsapp' ? 'Conexão do WhatsApp' : modal === 'panel' ? 'Adicionar painel' : modal === 'editPanel' ? 'Editar painel' : 'Novo grupo monitorado'} close={() => setModal(null)}>{modal === 'client' && <ClientForm submit={saveClient} clients={clients} openExisting={(found) => { setEditing(found); setModal('edit') }} groups={groups} plans={plans} close={() => setModal(null)} />}{modal === 'contacts' && contactReview && <ContactImport key={contactReview.source + contactReview.contacts.length} contacts={contactReview.contacts} source={contactReview.source} clients={clients} groups={groups} plans={plans} saveContact={saveReviewedContact} close={() => { setModal(null); setContactReview(null) }} done={(added, skipped) => { setModal(null); setContactReview(null); setToast(`Importação concluída: ${added} cadastrado${added === 1 ? '' : 's'}, ${skipped} pulado${skipped === 1 ? '' : 's'}.`) }} />}{modal === 'edit' && editing && <ClientForm submit={updateClient} clients={clients} groups={groups} plans={plans} client={editing} close={() => setModal(null)} remove={removeClient} />}{modal === 'send' && sendTo && <SendForm key={`${sendTo.phone}-${sendOptions.initialTemplate || ''}`} client={sendTo} templates={templates} wa={wa} protectedNumbers={protectedNumbers} close={() => setModal(null)} setToast={setToast} initialTemplate={sendOptions.initialTemplate} focus={sendOptions.focus} />}{modal === 'bulk' && <BulkForm clients={clients} filtered={filtered} templates={templates} wa={wa} protectedNumbers={protectedNumbers} close={() => setModal(null)} setToast={setToast} />}{modal === 'templates' && <TemplatesForm templates={templates} save={(list) => { setTemplates(list); setToast('Mensagens salvas') }} close={() => setModal(null)} />}{modal === 'whatsapp' && <WhatsAppPanel wa={wa} />}{modal === 'plans' && <PlansForm submit={savePlans} plans={plans} close={() => setModal(null)} />}{modal === 'panel' && <PanelForm submit={savePanel} close={() => setModal(null)} />}{modal === 'editPanel' && editingPanel && <PanelForm submit={updatePanel} close={() => setModal(null)} panel={editingPanel} remove={removePanel} />}{modal === 'group' && <GroupForm submit={saveGroup} close={() => setModal(null)} wa={wa} />}{modal === 'editGroup' && <GroupForm submit={updateGroup} close={() => setModal(null)} group={editingGroup} remove={removeGroup} wa={wa} />}</Modal>}{watch && <PromotionWatch key={watch.phone} watch={watch} close={() => setWatch(null)} />}{toast && <div className="toast"><Check size={16} /> {toast}</div>}</div>
}
function Nav({ icon, label, hint, count, active, click }) { return <button className={`nav-item ${active ? 'active' : ''}`} title={hint} aria-current={active ? 'page' : undefined} onClick={click}>{icon}<span>{label}</span>{count && <small>{count}</small>}</button> }
function Header({ eyebrow, title, description, action }) { return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="subheading">{description}</p></div>{action}</div> }
function Overview({ clients, groups, wa, received: serverReceived, setModal, go }) {
  const daysTo = (item) => Math.round((new Date(`${item.due}T12:00:00`) - new Date().setHours(12, 0, 0, 0)) / 86400000)
  const paying = clients.filter((item) => item.plan !== 'Parceiro' && item.due)
  const due = paying.filter((item) => { const days = daysTo(item); return days >= 0 && days <= 7 }).length
  const expired = paying.filter((item) => daysTo(item) < 0).length
  const active = clients.length - expired
  const revenue = clients.reduce((sum, item) => sum + (Number(item.value) || 0), 0)
  // "Recebido este mês" soma os comprovantes de Pix confirmado com data no mês atual — todo mês recalcula sozinho
  const received = serverReceived ? { total: serverReceived.total, count: serverReceived.count } : monthlyReceived(clients)
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite'
  const today = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  const upcoming = [...paying].sort((a, b) => a.due.localeCompare(b.due)).slice(0, 8)
  const monitored = groups.filter((group) => group.state === 'Monitorando').length
  const connected = wa.status === 'connected'
  const waTone = connected ? '' : wa.status === 'qr' || wa.status === 'connecting' ? 'wait' : 'off'
  return <div className="page">
    <Header eyebrow={today} title={`${greeting}, Rafael 👋`} description="Veja como está sua operação hoje e o que precisa da sua atenção." action={<div className="heading-actions"><button className="button ghost" onClick={() => go('Cobranças & Pix')}><CircleDollarSign size={17} /> Gerar cobrança</button><button className="button primary" onClick={() => setModal('client')}><Plus size={18} /> Novo cliente</button></div>} />
    <section className="metric-grid">
      <Metric label="Clientes ativos" value={active} change={`${clients.length} cadastrados no total`} note="" icon={<Users size={20} />} tone="green" />
      <Metric label="Vencem em 7 dias" value={due} change="Avise antes de vencer" note="" icon={<Clock3 size={20} />} tone="yellow" />
      <Metric label="Vencidos" value={expired} change={expired ? 'Precisam renovar' : 'Nenhum vencido'} note="" icon={<Clock3 size={20} />} tone={expired ? 'red' : 'green'} />
      <Metric label="WhatsApp" value={connected ? 'Conectado' : 'Desconectado'} change={connected ? `${monitored} grupo${monitored === 1 ? '' : 's'} monitorado${monitored === 1 ? '' : 's'}` : 'Conecte para enviar mensagens'} note="" icon={<Activity size={20} />} tone={connected ? 'blue' : 'red'} />
    </section>
    <section className="panel-card finance-summary" style={{ marginBottom: 16 }}>
      <span className="eyebrow">Recebido em {monthLabel()}</span>
      <h2>{money(received.total)}</h2>
      <p>{received.count} cliente{received.count === 1 ? '' : 's'} pagou este mês</p>
      <div className="progress"><i style={{ width: `${revenue ? Math.min(100, (received.total / revenue) * 100) : 0}%` }} /></div>
      <div className="summary-line"><span><i className="dot green" /> Já recebido</span><b>{money(received.total)}</b></div>
      <div className="summary-line"><span><i className="dot yellow" /> Total dos planos (mensalidades cadastradas)</span><b>{money(revenue)}</b></div>
    </section>
    <div className="content-grid">
      <section className="panel-card due-card"><div className="card-heading"><div><h2>Próximos vencimentos</h2><p>Os vencidos aparecem primeiro.</p></div><button className="link-button" onClick={() => go('Clientes')}>Ver todos <ArrowUpRight size={16} /></button></div>{upcoming.length ? upcoming.map((client) => <ClientRow key={client.id} client={client} />) : <p className="hint">Nenhum cliente com vencimento cadastrado ainda.</p>}</section>
      <section className={`panel-card bot-card ${connected ? '' : 'off'}`}><div className="card-heading"><div><h2>Conexão com o WhatsApp</h2><p>É por ela que o sistema envia mensagens e cuida dos grupos.</p></div><span className={`status-badge ${waTone}`}><i /> {connected ? 'Conectado' : wa.status === 'offline' ? 'Servidor fora do ar' : 'Desconectado'}</span></div><div className="bot-visual"><div className="pulse-ring"><Activity size={28} /></div><div><strong>{connected ? 'Tudo funcionando' : 'Ação necessária'}</strong><p>{connected ? (wa.number ? `Número conectado: +${wa.number}` : 'Pronto para enviar mensagens') : wa.status === 'offline' ? 'Abra o terminal e rode npm start.' : 'Clique no aviso no topo da página para conectar.'}</p></div></div><div className="bot-stats"><div><b>{monitored}</b><span>grupos monitorados</span></div><div><b>{clients.length}</b><span>clientes cadastrados</span></div><div><b>{expired}</b><span>vencidos</span></div></div></section>
    </div>
    <section className="quick-section"><p className="eyebrow">Atalhos</p><h2>O que você quer fazer?</h2><div className="shortcut-grid"><Shortcut icon={<Users />} title="Cadastrar ou editar clientes" description="Planos, valores e datas de vencimento" click={() => go('Clientes')} /><Shortcut icon={<CircleDollarSign />} title="Cobrar um cliente" description="Gerar o Pix e enviar pelo WhatsApp" click={() => go('Cobranças & Pix')} /><Shortcut icon={<Activity />} title="Ver os grupos" description="Quem está em dia e quem venceu" click={() => go('Grupos monitorados')} /></div></section>
  </div>
}
function Metric({ label, value, change, note, icon, tone }) { return <div className="metric-card"><div className={`metric-icon ${tone}`}>{icon}</div><div><span>{label}</span><strong className={typeof value === 'string' && value.length > 6 ? 'text' : undefined}>{value}</strong><p className={tone === 'yellow' ? 'attention' : ''}>{change} <small>{note}</small></p></div></div> }
function ClientRow({ client }) {
  const days = daysBetween(client.due)
  const when = days < 0 ? `venceu há ${-days} dia${days === -1 ? '' : 's'}` : days === 0 ? 'vence hoje' : days === 1 ? 'vence amanhã' : `vence em ${days} dias`
  return <div className="client-row"><span className="avatar">{client.type}</span><div className="client-main"><b>{client.name}</b><small>{client.phone} · {client.plan}</small></div><div className="client-date"><b><span className={`dot ${days < 0 ? 'danger' : days <= 7 ? 'warning' : 'active'}`} />{dateLabel(client.due)}</b><small>{when}</small></div></div>
}
function Shortcut({ icon, title, description, click }) { return <button className="shortcut" onClick={click}><div className="shortcut-icon">{icon}</div><div><b>{title}</b><p>{description}</p></div><ArrowUpRight size={17} /></button> }
function Clients({ items, query, setQuery, setModal, importClients, importSavedContacts, importContactFile, loadingContacts, filters, setFilters, plans, total, protectedNumbers, sendMessage, editClient }) { const [open, setOpen] = useState(false); const active = Number(Boolean(filters.status)) + Number(Boolean(filters.plan)); const planNames = [...plans.map((plan) => plan.name), 'Parceiro', 'Premium Vitalício']; return <div className="page"><Header eyebrow="Cadastro" title="Clientes" description="Aqui ficam todos os seus clientes com plano, valor e data de vencimento. Clique no lápis para editar ou no balão para enviar uma mensagem." action={<div className="heading-actions"><button className="button ghost" onClick={() => setModal('templates')}>Mensagens prontas</button><button className="button ghost" onClick={() => setModal('bulk')}><MessageCircle size={17} /> Enviar em massa</button><button className="button ghost" onClick={() => setModal('plans')}>Planos e valores</button><button className="button ghost" disabled={loadingContacts} onClick={importSavedContacts}>{loadingContacts ? 'Buscando…' : 'Buscar contatos do WhatsApp'}</button><label className="button ghost"><input type="file" accept=".vcf,.vcard,.csv,text/vcard,text/csv" hidden onChange={(event) => { const file = event.target.files[0]; event.target.value = ''; if (file) importContactFile(file) }} /> Importar agenda (.vcf/.csv)</label><label className="button ghost"><input type="file" accept=".json,application/json" hidden onChange={(event) => { const file = event.target.files[0]; event.target.value = ''; if (file) importClients(file) }} /> Importar lista (JSON)</label><button className="button primary" onClick={() => setModal('client')}><Plus size={17} /> Novo cliente</button></div>} /><div className="toolbar"><div className="search-field"><Search size={17} /><input placeholder="Buscar por nome, telefone ou grupo" aria-label="Buscar cliente" value={query} onChange={(event) => setQuery(event.target.value)} /></div><button className="button ghost" onClick={() => setOpen((value) => !value)}><Filter size={16} /> Filtros{active > 0 && ` (${active})`} <ChevronDown size={14} /></button></div>{open && <div className="filter-bar"><label>Status<select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="">Todos</option><option value="active">Em dia</option><option value="warning">Vence em breve (até 10 dias)</option><option value="danger">Vencido</option></select></label><label>Plano<select value={filters.plan} onChange={(event) => setFilters({ ...filters, plan: event.target.value })}><option value="">Todos</option>{planNames.map((name) => <option key={name}>{name}</option>)}</select></label><button className="button ghost" onClick={() => setFilters({ status: '', plan: '' })}>Limpar</button><span className="filter-count">{items.length} de {total} clientes</span></div>}<section className="panel-card table-card"><div className="table-head"><span>CLIENTE</span><span>PLANO</span><span>VENCIMENTO</span><span>VALOR</span><span>SITUAÇÃO</span><span /></div>{items.map((client) => { const protectedClient = isProtectedPhone(client.phone, protectedNumbers); const situation = clientStatus(client.due, client.plan); return <div className="table-row" key={client.id}><div className="table-client"><span className="avatar" style={{ background: client.type === '🔍' ? '#e5f7ee' : '#e9f0ff' }}>{client.type}</span><div><b>{client.name}</b><small>{client.phone} · {client.group}</small></div></div><div><b>{client.plan}</b><small>{client.panel}</small></div><div><b>{client.plan === 'Parceiro' ? 'Sem vencimento' : dateLabel(client.due)}</b><small>{client.plan === 'Parceiro' ? 'Parceiro' : (() => { const days = daysBetween(client.due); return days < 0 ? `venceu há ${-days} dia${days === -1 ? '' : 's'}` : days === 0 ? 'vence hoje' : `em ${days} dia${days === 1 ? '' : 's'}` })()}</small></div><strong>{money(client.value)}</strong><span className={`pill ${situation}`}>{situation === 'active' ? 'Em dia' : situation === 'warning' ? 'Vence em breve' : 'Vencido'}</span><div className="row-actions"><button className="more-button" disabled={protectedClient} title={protectedClient ? 'Número protegido — o sistema não manda mensagem para ele' : 'Enviar mensagem'} onClick={() => sendMessage(client)}><MessageCircle size={18} /></button><button className="more-button" title="Editar dados" onClick={() => editClient(client)}><Pencil size={17} /></button></div></div> })}{items.length === 0 && <div className="table-empty">Nenhum cliente encontrado. Ajuste a busca ou os filtros, ou clique em “Novo cliente”.</div>}</section></div> }
function Panels({ items, setModal, editPanel }) { return <div className="page"><Header eyebrow="Automação" title="Meus painéis" description="Cada painel tem uma palavra-chave. Quando o cliente escreve essa palavra no privado, o robô responde com a mensagem do painel." action={<button className="button primary" onClick={() => setModal('panel')}><Plus size={17} /> Novo painel</button>} /><div className="panel-grid">{items.map((panel) => <div className={`panel-card product-card ${panel.color}`} key={panel.id}><div className="product-top"><span className="product-symbol"><PanelsTopLeft size={20} /></span><button className="more-button" title="Editar painel" onClick={() => editPanel(panel)}><MoreHorizontal size={18} /></button></div><h2>{panel.name}</h2><p className="keyword">Palavra-chave: <b>{panel.keyword}</b></p><div className="message-preview">{panel.message}</div><div className="product-footer"><span><Users size={15} /> {panel.clients} clientes</span><button className="link-button" onClick={() => editPanel(panel)}>Editar <ArrowUpRight size={14} /></button></div></div>)}</div></div> }
const dueFilters = [
  { id: 'today', label: 'Vencem hoje', test: (days) => days === 0 },
  { id: 'week', label: 'Próximos 7 dias', test: (days) => days >= 1 && days <= 7 },
  { id: 'expired', label: 'Vencidos', test: (days) => days < 0 },
  { id: 'all', label: 'Todos', test: () => true },
]
const plain = (value) => String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const dueText = (days, plan) => (days === null ? (plan === 'Parceiro' ? 'Parceiro' : 'sem vencimento') : days < 0 ? `venceu há ${-days} dia${days === -1 ? '' : 's'}` : days === 0 ? 'vence hoje' : days === 1 ? 'vence amanhã' : `em ${days} dias`)

// Escolher um cliente cadastrado: busca por nome ou número e atalhos pelos vencimentos
function ClientPicker({ people, selected, onPick }) {
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState(null)
  const rows = useMemo(() => people.map((client) => ({ client, days: client.plan === 'Parceiro' || !client.due || client.due >= '2090' ? null : daysBetween(client.due) })), [people])
  const counts = Object.fromEntries(dueFilters.map((item) => [item.id, item.id === 'all' ? rows.length : rows.filter((row) => row.days !== null && item.test(row.days)).length]))
  const filter = chosen || (counts.today ? 'today' : counts.week ? 'week' : counts.expired ? 'expired' : 'all')
  const needle = plain(query.trim())
  const digits = needle.replace(/\D/g, '')
  const searching = needle.length > 0
  const active = dueFilters.find((item) => item.id === filter)
  const found = rows
    .filter(({ client, days }) => (searching ? plain(client.name).includes(needle) || (digits.length >= 3 && toDigits(client.phone).includes(digits)) : active.id === 'all' || (days !== null && active.test(days))))
    .sort((a, b) => (searching || active.id === 'all' ? plain(a.client.name).localeCompare(plain(b.client.name)) : active.id === 'expired' ? b.days - a.days : a.days - b.days) || plain(a.client.name).localeCompare(plain(b.client.name)))
  const limit = 50
  if (selected) {
    const days = selected.plan === 'Parceiro' || !selected.due || selected.due >= '2090' ? null : daysBetween(selected.due)
    return <div className="client-picker"><span className="pick-label">Cliente</span><div className="pick-selected"><span className="pick-avatar">{selected.type || '👤'}</span><span className="pick-main"><b>{selected.name}</b><small>{selected.phone} · {selected.plan} · {dueText(days, selected.plan)}</small></span><button type="button" onClick={() => onPick('')}>Trocar</button></div></div>
  }
  return <div className="client-picker">
    <span className="pick-label">Cliente</span>
    <div className="pick-search"><Search size={17} /><input placeholder="Buscar por nome ou número" aria-label="Buscar cliente" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus /></div>
    {!searching && <div className="pick-chips" role="tablist">{dueFilters.map((item) => <button key={item.id} type="button" role="tab" aria-selected={filter === item.id} className={filter === item.id ? 'on' : ''} onClick={() => setChosen(item.id)}>{item.label}<small>{counts[item.id]}</small></button>)}</div>}
    <div className="pick-list">
      {searching && <div className="pick-more">{found.length} resultado{found.length === 1 ? '' : 's'} em todos os clientes</div>}
      {found.slice(0, limit).map(({ client, days }) => <button type="button" key={client.id} className="pick-row" onClick={() => onPick(String(client.id))}><span className="pick-avatar">{client.type || '👤'}</span><span className="pick-main"><b>{client.name}</b><small>{client.phone} · {client.plan}</small></span><span className={`pick-due ${days !== null && days < 0 ? 'danger' : days !== null && days <= 3 ? 'warn' : ''}`}>{dueText(days, client.plan)}</span></button>)}
      {found.length === 0 && <div className="pick-empty">{searching ? 'Nenhum cliente encontrado com esse nome ou número.' : filter === 'today' ? 'Ninguém vence hoje. 🎉' : 'Nenhum cliente nesta lista.'}</div>}
      {found.length > limit && <div className="pick-more">Mostrando {limit} de {found.length}. Use a busca para achar os outros.</div>}
    </div>
  </div>
}
// Valor mensal que o cliente realmente pagou (total do Pix ÷ meses): vira o valor cobrado na próxima renovação
const perMonth = (amount, months) => { const value = Math.round((Number(amount) / Math.max(1, Number(months) || 1)) * 100) / 100; return value > 0 ? value : 0 }
function Payments({ clients, plans, wa, received, setToast }) {
  const people = useMemo(() => clients.filter((client) => client.phone && !String(client.phone).endsWith('@g.us')), [clients])
  const [mode, setMode] = useState('new')
  const [clientId, setClientId] = useState('')
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const [planName, setPlanName] = useState(plans[0]?.name || '')
  const [amount, setAmount] = useState(plans[0]?.value || 30)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [checking, setChecking] = useState(false)
  const [charge, setCharge] = useState(null) // { id, code, qr, amount, plan, name, phone }
  const [paid, setPaid] = useState(false)
  const [error, setError] = useState('')
  const [recent, setRecent] = useState([])
  const existing = people.find((item) => String(item.id) === clientId)
  const target = mode === 'new' ? { name: newName.trim(), phone: newPhone } : existing
  const phoneOk = toDigits(target?.phone || '').length >= 12
  const reset = () => { setCharge(null); setPaid(false); setError('') }
  const pickClient = (id) => {
    setClientId(id)
    const found = people.find((item) => String(item.id) === id)
    const plan = plans.find((item) => item.name === found?.plan)
    if (plan) { setPlanName(plan.name); setAmount(Number(found.value) > 0 ? found.value : plan.value) }
    reset()
  }
  // Cliente cadastrado no mesmo plano que já tem: sugere o valor personalizado dele; em outro plano, o valor de tabela
  const pickPlan = (name) => { const plan = plans.find((item) => item.name === name); setPlanName(name); setAmount(mode === 'existing' && existing?.plan === name && Number(existing.value) > 0 ? existing.value : plan?.value || amount); reset() }
  const normalValue = plans.find((item) => item.name === planName)?.value || 0
  const loadRecent = () => call('/api/payments/recent').then(setRecent).catch(() => {})
  useEffect(() => { loadRecent() }, [])

  const generatePix = async (thenSend = false) => {
    if (!phoneOk) { setError(mode === 'new' ? 'Digite o número com DDD, por exemplo (94) 99128-7627.' : 'Selecione um cliente com telefone válido.'); return }
    setLoading(true); setError(''); setPaid(false)
    try {
      const digits = toDigits(target.phone)
      const name = target.name || 'Cliente'
      const data = await call('/api/payments', { amount: Number(amount), plan: planName, client: { name, phone: digits }, externalReference: `CLIENTE-${digits}-${Date.now()}` })
      setCharge({ id: data.idTransaction, code: data.paymentCode, qr: data.qr, link: data.checkoutUrl || null, amount: Number(amount), plan: planName, name, phone: digits })
      setToast('Cobrança Pix criada')
      loadRecent()
      if (thenSend) await sendPix(data.paymentCode, { name, phone: digits }, data.checkoutUrl)
    } catch (failure) { setError(failure.message) } finally { setLoading(false) }
  }
  const copyCode = async () => { if (!charge) return; try { await navigator.clipboard.writeText(charge.code); setToast('Código Pix copiado') } catch { setToast('Não consegui copiar automaticamente — selecione e copie o código manualmente') } }
  // Manda o link da página de pagamento (o cliente copia o código ou lê o QR lá). Sem link, cai no copia e cola em duas mensagens.
  const sendPix = async (code = charge?.code, who = charge, link = charge?.link) => {
    if (!who || !code) return
    setSending(true)
    try {
      const to = jidOf({ phone: who.phone })
      if (link) await call('/api/whatsapp/send', { to, text: `Olá, ${who.name}! Segue o link para pagar o Pix de ${money(Number(amount))} (plano ${planName}):
${link}

É só abrir, copiar o código ou ler o QR Code no app do seu banco. 🙏` })
      else {
        await call('/api/whatsapp/send', { to, text: `Olá, ${who.name}! Segue o Pix de ${money(Number(amount))} (plano ${planName}). Copie o código da próxima mensagem e cole no app do seu banco (Pix copia e cola). 🙏` })
        await call('/api/whatsapp/send', { to, text: code, asPix: true })
      }
      setToast(`Pix enviado para ${who.name}`)
    } catch (failure) { setToast(failure.message) } finally { setSending(false) }
  }
  const checkPayment = async (silent = false) => {
    if (!charge || paid) return
    if (!silent) setChecking(true)
    try {
      const data = await call(`/api/payments/${charge.id}/status`)
      if (data.paid) { setPaid(true); setToast(`Pagamento de ${money(charge.amount)} confirmado`); loadRecent() }
      else if (!silent) setToast('Ainda não caiu. Assim que o cliente pagar, aparece aqui sozinho.')
    } catch (failure) { if (!silent) setToast(failure.message) } finally { setChecking(false) }
  }
  useEffect(() => {
    if (!charge || paid) return undefined
    const timer = setInterval(() => checkPayment(true), 4000)
    return () => clearInterval(timer)
  }, [charge, paid])

  const tabs = [['new', 'Número novo'], ['existing', 'Cliente cadastrado']]
  return <div className="page"><Header eyebrow="Financeiro" title="Cobranças e Pix" description="Digite o número do cliente, escolha o plano e gere o Pix. O sistema confere o pagamento sozinho e, ao cair, cadastra ou renova o cliente." action={!charge && <button className="button primary" onClick={() => generatePix(false)} disabled={loading}><Plus size={17} /> {loading ? 'Gerando...' : 'Gerar cobrança'}</button>} /><section className="finance-grid"><div className="pix-card"><div className="pix-top"><span>NOVA COBRANÇA PIX</span><CircleDollarSign size={20} /></div>
    {!charge && <>
      <div className="pix-tabs" role="tablist">{tabs.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={mode === key} className={mode === key ? 'on' : ''} onClick={() => { setMode(key); reset() }}>{label}</button>)}</div>
      {mode === 'new' ? <div className="pix-fields"><label className="field"><span>WhatsApp do cliente</span><input inputMode="tel" placeholder="(94) 99128-7627" value={newPhone} onChange={(event) => { setNewPhone(event.target.value); setError('') }} autoFocus /></label><label className="field"><span>Nome (opcional)</span><input placeholder="Como quer chamar o cliente" value={newName} onChange={(event) => setNewName(event.target.value)} /></label></div>
        : <ClientPicker people={people} selected={existing} onPick={pickClient} />}
      <label className="field"><span>Plano</span><select value={planName} onChange={(event) => pickPlan(event.target.value)}>{plans.map((item) => <option key={item.name} value={item.name}>{item.name} · {money(item.value)}</option>)}</select></label>
      <div className="pix-fields"><label className="field"><span>Valor normal do plano</span><input value={money(normalValue)} readOnly disabled /></label><label className="field"><span>Valor personalizado do cliente (R$)</span><input type="number" min="0.01" step="0.01" value={amount} onChange={(event) => { setAmount(event.target.value); reset() }} />{normalValue > 0 && Number(amount) !== normalValue && <small className="hint">{Number(amount) < normalValue ? 'Desconto' : 'Acréscimo'} de {money(Math.abs(normalValue - Number(amount)))} sobre o valor normal. Ao pagar, esse valor fica salvo para as próximas cobranças.</small>}</label></div>
      <h2>{money(Number(amount))}</h2><p>{planName} · {mode === 'new' ? 'quem pagar é cadastrado automaticamente como cliente' : 'ao pagar, o vencimento é renovado'}</p>
      {error && <div className="pix-alert" role="alert">{error}</div>}
      <div className="modal-actions"><button className="button light" onClick={() => generatePix(true)} disabled={loading || sending || wa?.status !== 'connected'} title={wa?.status !== 'connected' ? 'WhatsApp desconectado' : ''}>{loading || sending ? 'Enviando…' : 'Gerar e enviar no WhatsApp'} <MessageCircle size={15} /></button><button className="button light" onClick={() => generatePix(false)} disabled={loading}>Só gerar <ArrowUpRight size={15} /></button></div>
    </>}
    {charge && <div className="pix-result">
      <div className={`pix-state ${paid ? 'paid' : 'waiting'}`} role="status">{paid ? <><Check size={18} /> Pagamento confirmado! {charge.name} já está cadastrado/renovado.</> : <><i className="pulse" /> Aguardando pagamento… conferindo automaticamente</>}</div>
      <div className="pix-who"><b>{charge.name}</b><span>{phoneLabel(charge.phone)} · {charge.plan}</span><h2>{money(charge.amount)}</h2></div>
      {!paid && <>{charge.qr && <img className="pix-qr" src={charge.qr} alt="QR Code do Pix" width="200" height="200" />}<div className="pix-code">{charge.code}</div>
        <div className="modal-actions"><button className="button light" onClick={copyCode}>Copiar código <ArrowUpRight size={15} /></button><button className="button light" onClick={() => sendPix()} disabled={sending || wa?.status !== 'connected'} title={wa?.status !== 'connected' ? 'WhatsApp desconectado' : ''}>{sending ? 'Enviando…' : 'Enviar no WhatsApp'} <MessageCircle size={15} /></button><button className="button light" onClick={() => checkPayment(false)} disabled={checking}><RotateCw size={15} /> {checking ? 'Verificando…' : 'Verificar pagamento'}</button></div></>}
      <div className="modal-actions"><button className="button light" onClick={() => { reset(); setNewName(''); setNewPhone('') }}>{paid ? 'Nova cobrança' : 'Cancelar e voltar'}</button></div>
    </div>}
  </div><div className="panel-card finance-summary">{(() => { const total = clients.reduce((sum, client) => sum + (Number(client.value) || plans.find((plan) => plan.name === client.plan)?.value || 0), 0); const got = received ? received.total : monthlyReceived(clients).total; return <><span className="eyebrow">Resumo de {monthLabel()}</span><h2>{money(got)}</h2><p>{received ? `${received.count} cliente${received.count === 1 ? '' : 's'} pagou este mês (Pix confirmado)` : 'recebido este mês via Pix confirmado'}</p><div className="progress"><i style={{ width: `${total ? Math.min(100, (got / total) * 100) : 0}%` }} /></div><div className="summary-line"><span><i className="dot green" /> Já recebido</span><b>{money(got)}</b></div><div className="summary-line"><span><i className="dot yellow" /> Total das mensalidades cadastradas</span><b>{money(total)}</b></div></> })()}</div></section>
  {recent.length > 0 && <section className="panel-card recent-charges"><h2>Últimas cobranças</h2>{recent.map((item) => <div className="summary-line" key={item.idTransaction}><span><i className={`dot ${item.paidAt ? 'green' : item.expired ? 'danger' : 'yellow'}`} /> {item.name || 'Cliente'} · {item.phone ? phoneLabel(item.phone) : 'sem número'}{item.plan ? ` · ${item.plan}` : ''}</span><b>{money(item.amount)} · {item.paidAt ? 'Pago' : item.expired ? 'Expirado' : 'Aguardando'}</b></div>)}</section>}
  <RenewalRequests setToast={setToast} /><Cashout setToast={setToast} /></div> }

const chaveTypes = [{ value: 'EMAIL', label: 'E-mail' }, { value: 'TELEFONE', label: 'Telefone' }, { value: 'CPF', label: 'CPF' }, { value: 'CNPJ', label: 'CNPJ' }, { value: 'EVP', label: 'Aleatória (EVP)' }]
const cashoutStatus = (item) => item.ok === false ? (item.error || 'Falhou') : (item.message || item.status || item.code || 'Em processamento')

// Saque (cashout): manda saldo disponível pra qualquer chave Pix. Confirma antes de enviar porque move
// dinheiro de verdade e a LofyPay não tem como desfazer depois.
function Cashout({ setToast }) {
  const [items, setItems] = useState([])
  const [balance, setBalance] = useState(null)
  const [loading, setLoading] = useState(false)
  const refreshBalance = () => fetchBalance().then(setBalance).catch(() => {})
  useEffect(() => { fetchCashouts().then(setItems).catch(() => {}); refreshBalance() }, [])
  const submit = async (event) => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const payload = { amount: Number(data.get('amount')), name: data.get('name'), cpf: data.get('cpf'), keypix: data.get('keypix'), tipoChave: data.get('tipoChave') }
    if (!window.confirm(`Confirma o saque de ${money(payload.amount)} para ${payload.name} (chave Pix: ${payload.keypix})?\n\nEssa ação move dinheiro de verdade e não tem como desfazer.`)) return
    setLoading(true)
    try {
      const result = await requestCashout({ ...payload, idempotencyKey: `saque-${Date.now()}` })
      setItems((list) => [result, ...list])
      setToast(`Saque de ${money(payload.amount)} solicitado — ${cashoutStatus(result)}`)
      form.reset()
      refreshBalance()
    } catch (error) {
      setToast(`Falha no saque: ${error.message}`)
    } finally { setLoading(false) }
  }
  return <section className="panel-card finance-summary" style={{ marginTop: 16 }}>
    <span className="eyebrow">Saque</span>
    <h2 style={{ fontSize: 19, margin: '10px 0 3px' }}><Banknote size={18} /> Sacar saldo via Pix</h2>
    <p>Envie para qualquer chave Pix a partir do seu saldo disponível na LofyPay.</p>
    {/* A LofyPay não tem endpoint de saldo na API (só no painel deles, em Financeiro) — isso aqui é uma
        estimativa nossa: Pix confirmados menos saques já aceitos. Deixa isso bem claro pra não confundir com o valor oficial. */}
    {balance && <div style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 10, padding: '14px 16px', margin: '4px 0 16px' }}>
      <span className="eyebrow">Saldo estimado (não é o valor oficial da LofyPay)</span>
      <h3 style={{ margin: '6px 0 3px', fontSize: 23, fontFamily: 'Manrope, sans-serif', fontWeight: 800 }}>{money(balance.estimated)}</h3>
      <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>{money(balance.received)} recebido − {money(balance.withdrawn)} sacado · não inclui taxas da LofyPay nem prazo de liquidação — confira o valor oficial em Financeiro no painel deles antes de sacar</p>
    </div>}
    <form className="form-grid" onSubmit={submit} style={{ marginTop: 16 }}>
      <label>Valor do saque (R$)<input name="amount" required type="number" min="1" step="0.01" placeholder="250,00" /></label>
      <label>Nome do favorecido<input name="name" required placeholder="Maria da Silva" /></label>
      <label>CPF ou CNPJ<input name="cpf" required placeholder="123.456.789-09" /></label>
      <label>Chave Pix de destino<input name="keypix" required placeholder="maria@exemplo.com" /></label>
      <label className="full">Tipo da chave<select name="tipoChave" defaultValue="EMAIL">{chaveTypes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
      <div className="modal-actions"><button className="button primary" type="submit" disabled={loading}><ArrowUpRight size={16} /> {loading ? 'Enviando...' : 'Solicitar saque'}</button></div>
    </form>
    {items.length > 0 && <div style={{ marginTop: 20 }}>
      <p className="eyebrow" style={{ marginBottom: 10 }}>Últimos saques</p>
      {items.slice(0, 8).map((item, index) => <div className="summary-line" key={item.withdrawalId || item.id || index}><span><i className={`dot ${item.ok === false ? 'danger' : 'green'}`} /> {item.name} · {item.keypix}</span><b>{money(item.amount)} · {cashoutStatus(item)}</b></div>)}
    </div>}
  </section>
}
function Receipts() {
  const [month, setMonth] = useState('')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    const load = () => call(`/api/payments/received${month ? `?month=${month}` : ''}`).then((result) => { if (alive) { setData(result); setError('') } }).catch((failure) => { if (alive) setError(failure.message) })
    load()
    const timer = setInterval(load, 15000)
    return () => { alive = false; clearInterval(timer) }
  }, [month])
  const label = (key) => { const [year, mon] = key.split('-'); return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(new Date(Number(year), Number(mon) - 1, 1)) }
  return <div className="page"><Header eyebrow="Registros" title="Comprovantes" description="Pagamentos Pix confirmados, um por cliente. Cada pagamento entra aqui sozinho quando o cliente paga, ou quando você marca como pago." action={data && data.available.length > 1 ? <label className="field" style={{ minWidth: 200 }}><span>Mês</span><select value={data.month} onChange={(event) => setMonth(event.target.value)}>{data.available.map((key) => <option key={key} value={key}>{label(key)}</option>)}</select></label> : null} />
    {error && <p className="error">{error}</p>}
    {!data ? <p className="hint">Carregando…</p> : <>
      <section className="panel-card finance-summary" style={{ marginBottom: 16 }}><span className="eyebrow">Recebido em {label(data.month)}</span><h2>{money(data.total)}</h2><p>{data.count} cliente{data.count === 1 ? '' : 's'} pagou{data.count === 1 ? '' : 'ram'} neste mês</p></section>
      {data.items.length > 0 && <><p className="eyebrow">Pix confirmados pelo sistema ({data.items.length})</p><div className="receipt-grid" style={{ marginBottom: 20 }}>{data.items.map((item) => <div className="panel-card receipt-card" key={item.id}><div className="receipt-image"><CircleDollarSign size={24} /><span>{money(item.amount)}</span></div><div className="receipt-info"><div><b>{item.name}</b><small>{item.plan}{item.months > 1 ? ` · ${item.months} meses` : ''} · {new Date(item.paidAt).toLocaleString('pt-BR')}</small></div><span className="pill active">{item.manual ? 'Marcado como pago' : 'Pix confirmado'}</span></div></div>)}</div></>}
      {data.count === 0 && <section className="panel-card empty-state"><FileImage size={30} /><h3>Nenhum pagamento neste mês</h3><p>Quando um cliente pagar um Pix gerado pelo sistema, o comprovante aparece aqui.</p></section>}
    </>}
  </div>
}
function Modal({ title, eyebrow = 'Cadastro', close, wide, children }) { return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && close()}><div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}><div className="modal-heading"><div><p className="eyebrow">{eyebrow}</p><h2>{title}</h2></div><button className="icon-button" onClick={close}><X size={19} /></button></div>{children}</div></div> }
function ClientForm({ submit, clients = [], groups, plans, close, client, remove, openExisting }) {
  const [plan, setPlan] = useState(client ? client.plan : plans[0].name)
  const [value, setValue] = useState(client ? client.value : plans[0].value)
  const [typed, setTyped] = useState(client?.phone || '')
  const typedTail = toDigits(typed).slice(-8)
  const existing = typedTail.length === 8 ? clients.find((item) => item.id !== client?.id && !String(item.phone).endsWith('@g.us') && toDigits(item.phone).slice(-8) === typedTail) : null
  const base = [...plans, partnerPlan]
  const options = base.some((item) => item.name === plan) ? base : [...base, { name: plan, type: client?.type || '', value }]
  // Checkboxes em vez de menu de escolha única: um cliente pode estar em mais de um grupo ao mesmo tempo
  // (ex.: plano Sawney + Placa dá acesso ao grupo comum E ao de placas). Antes era um campo de texto com
  // autocompletar, que só sugeria o que combinava com o texto já preenchido — por isso só aparecia 1 grupo.
  const referrerName = client?.referredBy ? clients.find((item) => String(item.id) === String(client.referredBy))?.name || 'cliente removido' : ''
  const currentGroups = new Set(String(client ? client.group : groups[0]?.name || '').split(',').map((item) => item.trim()).filter(Boolean))
  return <form className="form-grid" onSubmit={submit}>
    <label>Nome do cliente<input name="name" required defaultValue={client?.name} placeholder="Ex.: João da Silva" /></label>
    <label>WhatsApp<input name="phone" required defaultValue={client?.phone} onChange={(event) => setTyped(event.target.value)} placeholder="(94) 99128-7627" />{existing && <span className="presence existing">⚠️ Este número já está cadastrado: <b>{existing.name}</b> · {existing.plan}{existing.plan !== 'Parceiro' && existing.due ? ` · vence ${new Date(`${existing.due}T12:00:00`).toLocaleDateString('pt-BR')}` : ''}. {openExisting && <button type="button" className="link-button" onClick={() => openExisting(existing)}>Editar este cliente</button>}</span>}<GroupPresence phone={typed} /></label>
    <label className="full">Grupos (marque todos que o cliente tem acesso)<div className="group-checks">{groups.map((group) => <label key={group.id}><input type="checkbox" name="group" value={group.name} defaultChecked={currentGroups.has(group.name)} /> {group.name}</label>)}{groups.length === 0 && <small>Nenhum grupo cadastrado ainda — vá em "Grupos monitorados" pra adicionar.</small>}</div></label>
    <label>Plano<select name="plan" value={plan} onChange={(event) => { setPlan(event.target.value); setValue(planByName(plans, event.target.value).value) }}>{options.map((item) => <option key={item.name} value={item.name}>{item.type} {item.name}{plans.includes(item) && ` · ${money(item.value)}`}</option>)}</select></label>
    {/* Parceiro não paga mensalidade nem tem vencimento — por isso esses 2 campos somem quando esse plano está selecionado (nem entram no formulário) */}
    {plan !== 'Parceiro' && <label>Valor personalizado do cliente (R$/mês)<input name="value" required type="number" min="0" step="0.01" value={value} onChange={(event) => setValue(event.target.value)} /><small className="hint">Valor normal do plano {plan}: {money(planByName(plans, plan).value)}{Number(value) !== planByName(plans, plan).value ? ' — este cliente paga um valor diferente' : ''}. É esse valor que vai na cobrança.</small></label>}
    {plan !== 'Parceiro' && <label className="full">Data de vencimento<input name="due" required type="date" defaultValue={client?.due || '2026-10-21'} /></label>}
    {plan === 'Parceiro' && <p className="full" style={{ color: 'var(--muted)', fontSize: 11, margin: 0 }}>Parceiro não paga mensalidade e não tem data de vencimento — não gera cobrança nem renovação automática.</p>}
    {referrerName ? <p className="full" style={{ color: 'var(--muted)', fontSize: 11, margin: 0 }}>Indicado por <b>{referrerName}</b> (o bônus de +1 mês já foi dado).</p>
      : <label className="full">Indicado por (opcional — quem indicou ganha +1 mês)<select name="referredBy" defaultValue=""><option value="">Ninguém</option>{clients.filter((item) => item.plan !== 'Parceiro' && item.id !== client?.id && String(item.due).slice(0, 4) < '2090').map((item) => <option key={item.id} value={item.id}>{item.name} · {item.plan}</option>)}</select></label>}
    {!client && plan !== 'Parceiro' && <label className="full group-checks"><span><input type="checkbox" name="sendInvite" defaultChecked /> Se ele ainda não estiver no grupo, enviar o link no WhatsApp</span></label>}
    {client?.referrals?.length > 0 && <p className="full" style={{ color: 'var(--muted)', fontSize: 11, margin: 0 }}>Indicações deste cliente ({client.referrals.length}): {client.referrals.map((item) => `${item.name} (${new Date(`${item.at}T12:00:00`).toLocaleDateString('pt-BR')})`).join(', ')}</p>}
    <div className="modal-actions">{remove && <button type="button" className="button ghost danger" onClick={remove}>Excluir</button>}<button type="button" className="button ghost" onClick={close}>Cancelar</button><button className="button primary" type="submit"><Check size={16} /> Salvar cliente</button></div>
  </form>
}
function PanelForm({ submit, close, panel, remove }) { return <form className="form-grid" onSubmit={submit}><label>Nome do painel<input name="name" required defaultValue={panel?.name} placeholder="Ex.: Consulta completa" /></label><label>Palavra-chave<input name="keyword" required defaultValue={panel?.keyword} placeholder="Ex.: consultar" /></label><label className="full">Mensagem automática<textarea name="message" required rows="4" defaultValue={panel?.message} placeholder="Use {nome} e {link} para personalizar a mensagem." /></label><div className="modal-actions">{remove && <button type="button" className="button ghost danger" onClick={remove}>Excluir</button>}<button type="button" className="button ghost" onClick={close}>Cancelar</button><button className="button primary" type="submit"><Check size={16} /> Salvar painel</button></div></form> }
function GroupForm({ submit, close, group, remove, wa }) {
  const [name, setName] = useState(group?.name || '')
  const [identifier, setIdentifier] = useState(group?.identifier || '')
  const [link, setLink] = useState('')
  const [lookup, setLookup] = useState({ loading: false, error: '', ok: '' })
  const findId = async () => {
    setLookup({ loading: true, error: '', ok: '' })
    try { const info = await fetchGroupInfo(link); setIdentifier(info.id); if (!name) setName(info.name); setLookup({ loading: false, error: '', ok: `Encontrado: ${info.name} (${info.size} participantes)` }) }
    catch (error) { setLookup({ loading: false, error: error.message, ok: '' }) }
  }
  return <form className="form-grid" onSubmit={submit}>
    <label className="full">Link do grupo (opcional)<span className="link-row"><input value={link} onChange={(event) => setLink(event.target.value)} placeholder="https://chat.whatsapp.com/..." /><button type="button" className="button ghost" disabled={!link.trim() || lookup.loading || wa.status !== 'connected'} onClick={findId}>{lookup.loading ? 'Buscando…' : 'Buscar ID'}</button></span></label>
    {wa.status !== 'connected' && <p className="hint full">Conecte o WhatsApp (indicador no topo) para buscar o ID pelo link.</p>}
    {lookup.error && <p className="error full">{lookup.error}</p>}
    {lookup.ok && <p className="hint full">✔ {lookup.ok}</p>}
    <label className="full">Nome do grupo<input name="name" required value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Grupo comum Sawney" /></label>
    <label className="full">ID ou número do grupo<input name="identifier" required value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="120363000000000000@g.us" /></label>
    {group && <label className="full"><span><input type="checkbox" name="paused" defaultChecked={group.state === 'Pausado'} /> Pausar monitoramento deste grupo</span></label>}
    <div className="modal-actions">{remove && <button type="button" className="button ghost danger" onClick={remove}>Remover grupo</button>}<button type="button" className="button ghost" onClick={close}>Cancelar</button><button className="button primary" type="submit"><Check size={16} /> {group ? 'Salvar' : 'Começar a monitorar'}</button></div>
  </form>
}
function PlansForm({ submit, plans, close }) {
  const [items, setItems] = useState(plans)
  const [draft, setDraft] = useState({ name: '', type: '✨', value: '', panel: 'Painel' })
  const [error, setError] = useState('')
  const addPlan = () => {
    const name = draft.name.trim()
    const value = Number(draft.value)
    if (!name || !draft.value || !Number.isFinite(value) || value <= 0 || !draft.panel.trim()) {
      setError('Preencha nome, painel e um valor maior que zero.')
      return
    }
    if (items.some((plan) => plan.name.toLowerCase() === name.toLowerCase())) {
      setError('Já existe um plano com esse nome.')
      return
    }
    setItems((current) => [...current, { name, type: draft.type.trim() || '✨', value, panel: draft.panel.trim() }])
    setDraft({ name: '', type: '✨', value: '', panel: 'Painel' })
    setError('')
  }
  const save = (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    submit(items.map((plan) => ({ ...plan, value: Number(form.get(`value:${plan.name}`)) })), form.has('applyAll'))
  }
  return <form className="form-grid" onSubmit={save}>
    <p className="hint full">Altere os valores dos planos existentes ou cadastre um novo. As mudanças serão usadas nas cobranças e nas respostas do robô.</p>
    {items.map((plan) => <label key={plan.name}>{plan.type} {plan.name} (R$)<input name={`value:${plan.name}`} required type="number" min="0" step="0.01" defaultValue={plan.value} /></label>)}
    <div className="full">
      <h3>Adicionar plano</h3>
      <div className="form-grid">
        <label>Nome do plano<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="Ex.: Plano anual" /></label>
        <label>Ícone<input value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value })} maxLength={8} /></label>
        <label>Valor mensal (R$)<input type="number" min="0.01" step="0.01" value={draft.value} onChange={(event) => setDraft({ ...draft, value: event.target.value })} placeholder="Ex.: 49,90" /></label>
        <label>Painel associado<input value={draft.panel} onChange={(event) => setDraft({ ...draft, panel: event.target.value })} placeholder="Ex.: Consulta completa" /></label>
      </div>
      <button type="button" className="button ghost" style={{ marginTop: 12 }} onClick={addPlan}><Plus size={16} /> Adicionar plano</button>
    </div>
    {error && <p className="error full" role="alert">{error}</p>}
    <label className="full"><span><input type="checkbox" name="applyAll" /> Aplicar o novo valor também aos clientes que já estão nesses planos</span></label>
    <div className="modal-actions"><button type="button" className="button ghost" onClick={close}>Cancelar</button><button className="button primary" type="submit"><Check size={16} /> Salvar valores</button></div>
  </form>
}
export default App
