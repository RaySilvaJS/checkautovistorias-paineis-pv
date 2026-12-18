import { useEffect, useMemo, useRef, useState } from 'react'
import { Bot, Megaphone, Moon, Sun, Pencil, Activity, ArrowUpRight, Banknote, Bell, Check, ChevronDown, CircleDollarSign, RotateCw, Clock3, FileImage, Filter, LayoutDashboard, Menu, MessageCircle, MoreHorizontal, PanelsTopLeft, Plus, Search, Settings2, ShieldCheck, Users, X } from 'lucide-react'
import { Broadcast } from './Broadcast.jsx'
import { BotEditor } from './BotEditor.jsx'
import { Groups } from './Groups.jsx'
import { ackPayment, API, call, jidOf, fetchBalance, fetchCashouts, fetchConfirmed, fetchState, setPlanPrices, fetchGroupInfo, isProtectedPhone, pushState, requestCashout, toDigits, BulkForm, GroupPresence, PromotionWatch, RenewalRequests, SendForm, TemplatesForm, WhatsAppChip, WhatsAppPanel, loadTemplates, useProtectedNumbers, useWhatsApp } from './Messaging.jsx'
import './index.css'
import './theme.css'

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
const loadPlans = () => { try { const saved = JSON.parse(localStorage.getItem('checkauto-plans') || '{}'); return defaultPlans.map((plan) => ({ ...plan, value: Number(saved[plan.name]) >= 0 && saved[plan.name] !== undefined ? Number(saved[plan.name]) : plan.value })) } catch { return defaultPlans } }
// Junta o que já está salvo no servidor com a lista de planos atual: mantém o valor de quem já existe (nunca
// mexe em Sawney/Sawney + Placa/Painel já configurados) e só adiciona o que for novo (o plano "Placa").
const mergePlans = (serverPlans) => { const byName = new Map(serverPlans.map((plan) => [plan.name, plan])); return defaultPlans.map((plan) => byName.get(plan.name) || plan) }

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
  const views = ['Visão geral', 'Clientes', 'Meus painéis', 'Grupos monitorados', 'Divulgação de grupos', 'Respostas automáticas', 'Cobranças & Pix', 'Comprovantes']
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
  const [toast, setToast] = useState('')
  const [watch, setWatch] = useState(null)
  useEffect(() => setPlanPrices(plans), [plans])
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem('checkauto-theme', theme) } catch { /* sem storage */ } }, [theme])
  useEffect(() => { try { localStorage.setItem('checkauto-audit', JSON.stringify(audit)) } catch { /* sem espaço */ } }, [audit])
  useEffect(() => localStorage.setItem('checkauto-clients', JSON.stringify(clients)), [clients])
  useEffect(() => localStorage.setItem('checkauto-plans', JSON.stringify(Object.fromEntries(plans.map((plan) => [plan.name, plan.value])))), [plans])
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
  const filtered = useMemo(() => clients.filter((item) => `${item.name} ${item.phone} ${item.group}`.toLowerCase().includes(query.toLowerCase()) && (!filters.status || item.status === filters.status) && (!filters.plan || item.plan === filters.plan)), [clients, query, filters])
  // O cliente pode estar em mais de um grupo ao mesmo tempo (ex.: plano Sawney + Placa dá acesso a 2 grupos) —
  // os grupos marcados vêm todos com name="group" e ficam juntos, separados por vírgula.
  const groupsOf = (form) => form.getAll('group').join(', ') || 'Privado'
  // Parceiro não tem campo de valor/vencimento no formulário (fica oculto), então o FormData vem sem eles —
  // aqui cai pro sentinel de "sem vencimento" (data bem no futuro, como já é feito pros planos vitalícios).
  const dueOf = (form) => form.get('due') || '2099-12-31'
  // Indicação: quem indica um cliente novo ganha +1 mês (30 dias, como nas renovações) no plano atual. Só conta uma vez por cliente indicado.
  const creditReferral = (list, referrerId, referredName) => list.map((client) => String(client.id) === String(referrerId) && client.plan !== 'Parceiro' ? { ...client, due: addDays(client.due, 30), status: clientStatus(addDays(client.due, 30), client.plan), referrals: [...(client.referrals || []), { name: referredName, at: todayISO() }] } : client)
  const saveClient = (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const referrer = form.get('referredBy') || ''; const dupTail = toDigits(form.get('phone')).slice(-8); const dup = dupTail.length === 8 && clients.find((item) => !String(item.phone).endsWith('@g.us') && toDigits(item.phone).slice(-8) === dupTail); if (dup && !window.confirm(`Este número já está cadastrado como ${dup.name} (${dup.plan}). Cadastrar de novo cria um cliente repetido — o ideal é editar o existente. Cadastrar mesmo assim?`)) return; setClients((list) => [{ id: Date.now(), ...(referrer && { referredBy: referrer }), name: form.get('name'), phone: normalizePhone(form.get('phone')), group: groupsOf(form), type: planByName(plans, form.get('plan')).type, plan: form.get('plan'), value: Number(form.get('value')), due: dueOf(form), status: clientStatus(dueOf(form), form.get('plan')), panel: planByName(plans, form.get('plan')).panel }, ...(referrer ? creditReferral(list, referrer, form.get('name')) : list)]); setModal(null); setWatch({ name: form.get('name'), phone: normalizePhone(form.get('phone')) }); setToast(referrer ? 'Cliente cadastrado — quem indicou ganhou +1 mês' : 'Cliente cadastrado com sucesso') }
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
  const savePlans = (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const next = plans.map((plan) => ({ ...plan, value: Math.max(0, Number(form.get(plan.name)) || 0) }))
    setPlans(next)
    if (form.get('applyAll')) setClients((list) => list.map((client) => { const plan = next.find((item) => item.name === client.plan); return plan ? { ...client, value: plan.value } : client }))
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
        setClients((list) => list.map((client) => client.id === found.id ? { ...client, ...(chosen && { plan: chosen.name, type: chosen.type, panel: chosen.panel, value: chosen.value }), due, status: clientStatus(due), receipts: [...(client.receipts || []), receipt] } : client))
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
  const go = (next) => { setView(next); setSidebarOpen(false) }
  const restartBot = async () => {
    if (!window.confirm('Reiniciar o bot agora? O WhatsApp fica fora do ar por alguns segundos.')) return
    try { await call('/api/restart', {}); setToast('Reiniciando o bot… a página recarrega em instantes'); setTimeout(() => window.location.reload(), 8000) } catch (error) { setToast(error.message) }
  }

  return <div className="app-shell">{sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}<aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}><div className="brand"><div className="brand-mark"><ShieldCheck size={19} /></div><div><strong>checkauto</strong><span>painéis & cobrança</span></div></div><div className="workspace-select"><span className="avatar avatar-orange">CV</span><div><b>Conta principal</b><small>Operação ativa</small></div><ChevronDown size={15} /></div><nav><p className="nav-label">Operação</p><Nav icon={<LayoutDashboard size={18} />} label="Visão geral" active={view === 'Visão geral'} click={() => go('Visão geral')} /><Nav icon={<Users size={18} />} label="Clientes" count={clients.length} active={view === 'Clientes'} click={() => go('Clientes')} /><Nav icon={<PanelsTopLeft size={18} />} label="Meus painéis" active={view === 'Meus painéis'} click={() => go('Meus painéis')} /><Nav icon={<Activity size={18} />} label="Grupos monitorados" active={view === 'Grupos monitorados'} click={() => go('Grupos monitorados')} /><Nav icon={<Megaphone size={18} />} label="Divulgação de grupos" active={view === 'Divulgação de grupos'} click={() => go('Divulgação de grupos')} /><Nav icon={<Bot size={18} />} label="Respostas automáticas" active={view === 'Respostas automáticas'} click={() => go('Respostas automáticas')} /><p className="nav-label space-top">Gestão</p><Nav icon={<CircleDollarSign size={18} />} label="Cobranças & Pix" active={view === 'Cobranças & Pix'} click={() => go('Cobranças & Pix')} /><Nav icon={<FileImage size={18} />} label="Comprovantes" count="4" active={view === 'Comprovantes'} click={() => go('Comprovantes')} /></nav><div className="sidebar-bottom"><Nav icon={<Settings2 size={18} />} label="Configurações" click={() => { setToast('Configurações em breve'); setSidebarOpen(false) }} /><div className="help-card"><MessageCircle size={16} /><div><b>Precisa de ajuda?</b><small>Fale com o suporte</small></div><ArrowUpRight size={15} /></div></div></aside><main className="main-content"><header className="topbar"><button className="mobile-menu icon-button" aria-label="Abrir menu" onClick={() => setSidebarOpen(true)}><Menu size={20} /></button><div className="breadcrumbs"><span>Operação</span><b>/</b><strong>{view}</strong></div><div className="top-actions"><button className="icon-button theme-toggle" title={theme === 'dark' ? 'Tema claro' : 'Tema escuro'} aria-label="Alternar tema" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}</button><WhatsAppChip wa={wa} onClick={() => setModal('whatsapp')} /><button className="icon-button" title="Reiniciar o bot (aplica as mudanças)" aria-label="Reiniciar o bot" onClick={restartBot}><RotateCw size={19} /></button><button className="icon-button notification"><Bell size={19} /><em /></button><div className="user-avatar">RS</div></div></header>{view === 'Visão geral' && <Overview clients={clients} setModal={setModal} go={go} />}{view === 'Clientes' && <Clients items={filtered} query={query} setQuery={setQuery} setModal={setModal} importClients={importClients} filters={filters} setFilters={setFilters} plans={plans} total={clients.length} protectedNumbers={protectedNumbers} sendMessage={(client) => { setSendTo(client); setModal('send') }} editClient={(client) => { setEditing(client); setModal('edit') }} />}{view === 'Meus painéis' && <Panels items={panels} setModal={setModal} editPanel={(panel) => { setEditingPanel(panel); setModal('editPanel') }} />}{view === 'Grupos monitorados' && <Groups items={groups} clients={clients} setModal={setModal} editGroup={(group) => { setEditingGroup(group); setModal('editGroup') }} clearGroups={clearGroups} toggleGroup={toggleGroup} plans={plans} sendMessage={sendToMember} audit={audit} setAudit={setAudit} wa={wa} setToast={setToast} />}{view === 'Divulgação de grupos' && <Broadcast wa={wa} />}{view === 'Respostas automáticas' && <BotEditor setToast={setToast} />}{view === 'Cobranças & Pix' && <Payments clients={clients} plans={plans} wa={wa} setToast={setToast} />}{view === 'Comprovantes' && <Receipts clients={clients} />}</main>{modal && <Modal wide={['bulk', 'templates'].includes(modal)} title={modal === 'client' ? 'Novo cliente' : modal === 'plans' ? 'Planos e valores' : modal === 'editGroup' ? 'Editar grupo' : modal === 'edit' ? 'Editar cliente' : modal === 'send' ? `Mensagem para ${sendTo?.name || sendTo?.phone}` : modal === 'bulk' ? 'Enviar em massa' : modal === 'templates' ? 'Mensagens programadas' : modal === 'whatsapp' ? 'Conexão do WhatsApp' : modal === 'panel' ? 'Adicionar painel' : modal === 'editPanel' ? 'Editar painel' : 'Novo grupo monitorado'} close={() => setModal(null)}>{modal === 'client' && <ClientForm submit={saveClient} clients={clients} openExisting={(found) => { setEditing(found); setModal('edit') }} groups={groups} plans={plans} close={() => setModal(null)} />}{modal === 'edit' && editing && <ClientForm submit={updateClient} clients={clients} groups={groups} plans={plans} client={editing} close={() => setModal(null)} remove={removeClient} />}{modal === 'send' && sendTo && <SendForm key={`${sendTo.phone}-${sendOptions.initialTemplate || ''}`} client={sendTo} templates={templates} wa={wa} protectedNumbers={protectedNumbers} close={() => setModal(null)} setToast={setToast} initialTemplate={sendOptions.initialTemplate} focus={sendOptions.focus} />}{modal === 'bulk' && <BulkForm clients={clients} filtered={filtered} templates={templates} wa={wa} protectedNumbers={protectedNumbers} close={() => setModal(null)} setToast={setToast} />}{modal === 'templates' && <TemplatesForm templates={templates} save={(list) => { setTemplates(list); setToast('Mensagens salvas') }} close={() => setModal(null)} />}{modal === 'whatsapp' && <WhatsAppPanel wa={wa} />}{modal === 'plans' && <PlansForm submit={savePlans} plans={plans} close={() => setModal(null)} />}{modal === 'panel' && <PanelForm submit={savePanel} close={() => setModal(null)} />}{modal === 'editPanel' && editingPanel && <PanelForm submit={updatePanel} close={() => setModal(null)} panel={editingPanel} remove={removePanel} />}{modal === 'group' && <GroupForm submit={saveGroup} close={() => setModal(null)} wa={wa} />}{modal === 'editGroup' && editingGroup && <GroupForm submit={updateGroup} close={() => setModal(null)} group={editingGroup} remove={removeGroup} wa={wa} />}</Modal>}{watch && <PromotionWatch key={watch.phone} watch={watch} close={() => setWatch(null)} />}{toast && <div className="toast"><Check size={16} /> {toast}</div>}</div>
}
function Nav({ icon, label, count, active, click }) { return <button className={`nav-item ${active ? 'active' : ''}`} onClick={click}>{icon}<span>{label}</span>{count && <small>{count}</small>}</button> }
function Header({ eyebrow, title, description, action }) { return <div className="page-heading"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="subheading">{description}</p></div>{action}</div> }
function Overview({ clients, setModal, go }) { const daysTo = (item) => Math.round((new Date(`${item.due}T12:00:00`) - new Date().setHours(12, 0, 0, 0)) / 86400000); const paying = clients.filter((item) => item.plan !== 'Parceiro' && item.due); const due = paying.filter((item) => { const days = daysTo(item); return days >= 0 && days <= 7 }).length; const expired = paying.filter((item) => daysTo(item) < 0).length; const active = clients.length - expired; const revenue = clients.reduce((sum, item) => sum + item.value, 0); const received = monthlyReceived(clients); return <div className="page">{/* "Recebido este mês" soma os comprovantes de Pix confirmado com data no mês atual — todo mês recalcula sozinho, sem precisar mexer em nada */}<Header eyebrow="SEGUNDA-FEIRA, 21 DE SETEMBRO DE 2026" title="Bom dia, Rafael 👋" description="Acompanhe sua operação e mantenha seus clientes em dia." action={<div className="heading-actions"><button className="button ghost" onClick={() => go('Cobranças & Pix')}><CircleDollarSign size={16} /> Gerar cobrança</button><button className="button primary" onClick={() => setModal('client')}><Plus size={17} /> Novo cliente</button></div>} /><section className="metric-grid"><Metric label="Clientes ativos" value={active} change="+12%" note="vs. mês anterior" icon={<Users size={18} />} tone="green" /><Metric label="Vencem esta semana" value={due} change={`${expired} vencidos`} note="próximos 7 dias" icon={<Clock3 size={18} />} tone="yellow" /><Metric label="Receita prevista" value={money(revenue)} change="+8,4%" note="neste ciclo" icon={<CircleDollarSign size={18} />} tone="orange" /><Metric label="Bot & grupos" value="Online" change="3 grupos" note="monitorando agora" icon={<Activity size={18} />} tone="blue" /></section><section className="panel-card finance-summary" style={{ marginBottom: 16 }}><span className="eyebrow">RECEBIDO EM {monthLabel().toUpperCase()}</span><h2>{money(received.total)}</h2><p>já entrou este mês via Pix confirmado · {received.count} pagamento{received.count === 1 ? '' : 's'}</p><div className="progress"><i style={{ width: `${revenue ? Math.min(100, (received.total / revenue) * 100) : 0}%` }} /></div><div className="summary-line"><span><i className="dot green" /> Recebido</span><b>{money(received.total)}</b></div><div className="summary-line"><span><i className="dot yellow" /> Receita prevista do ciclo</span><b>{money(revenue)}</b></div></section><div className="content-grid"><section className="panel-card due-card"><div className="card-heading"><div><h2>Próximos vencimentos</h2><p>Clientes que precisam de atenção</p></div><button className="link-button" onClick={() => go('Clientes')}>Ver todos <ArrowUpRight size={15} /></button></div>{clients.map((client) => <ClientRow key={client.id} client={client} />)}</section><section className="panel-card bot-card"><div className="card-heading"><div><h2>Status do bot</h2><p>Monitoramento em tempo real</p></div><span className="status-badge"><i /> Operacional</span></div><div className="bot-visual"><div className="pulse-ring"><Activity size={27} /></div><div><strong>Conexão estável</strong><p>Última sincronização há 4 minutos</p></div></div><div className="bot-stats"><div><b>3</b><span>grupos ativos</span></div><div><b>{clients.length}</b><span>clientes lidos</span></div><div><b>99,8%</b><span>disponibilidade</span></div></div></section></div><section className="quick-section"><p className="eyebrow">ATALHOS</p><h2>Continue de onde parou</h2><div className="shortcut-grid"><Shortcut icon={<Users />} title="Gerenciar clientes" description="Cadastre, edite e acompanhe vencimentos" click={() => go('Clientes')} /><Shortcut icon={<PanelsTopLeft />} title="Configurar painéis" description="Defina palavras-chave e mensagens automáticas" click={() => go('Meus painéis')} /><Shortcut icon={<Activity />} title="Grupos monitorados" description="Adicione ou remova grupos do bot" click={() => go('Grupos monitorados')} /></div></section></div> }
function Metric({ label, value, change, note, icon, tone }) { return <div className="metric-card"><div className={`metric-icon ${tone}`}>{icon}</div><div><span>{label}</span><strong>{value}</strong><p className={tone === 'yellow' ? 'attention' : ''}>{change} <small>{note}</small></p></div></div> }
function ClientRow({ client }) { return <div className="client-row"><span className="avatar" style={{ background: client.type === '🔍' ? '#e5f7ee' : '#e9f0ff' }}>{client.type}</span><div className="client-main"><b>{client.name}</b><small>{client.phone} · {client.plan}</small></div><div className="client-date"><span className={`dot ${client.status}`} /> <b>{dateLabel(client.due)}</b><small>{client.status === 'danger' ? 'vence em 6 dias' : client.status === 'warning' ? 'vence em 10 dias' : 'vence em 30 dias'}</small></div><button className="more-button"><MoreHorizontal size={18} /></button></div> }
function Shortcut({ icon, title, description, click }) { return <button className="shortcut" onClick={click}><div className="shortcut-icon">{icon}</div><div><b>{title}</b><p>{description}</p></div><ArrowUpRight size={17} /></button> }
function Clients({ items, query, setQuery, setModal, importClients, filters, setFilters, plans, total, protectedNumbers, sendMessage, editClient }) { const [open, setOpen] = useState(false); const active = Number(Boolean(filters.status)) + Number(Boolean(filters.plan)); const planNames = [...plans.map((plan) => plan.name), 'Parceiro', 'Premium Vitalício']; return <div className="page"><Header eyebrow="BASE DE CLIENTES" title="Clientes" description="Cadastre acessos, planos, valores e vencimentos em um só lugar." action={<div className="heading-actions"><button className="button ghost" onClick={() => setModal('templates')}>Mensagens</button><button className="button ghost" onClick={() => setModal('bulk')}><MessageCircle size={16} /> Enviar em massa</button><button className="button ghost" onClick={() => setModal('plans')}>Planos e valores</button><label className="button ghost"><input type="file" accept=".json,application/json" hidden onChange={(event) => { const file = event.target.files[0]; event.target.value = ''; if (file) importClients(file) }} /> Importar JSON</label><button className="button primary" onClick={() => setModal('client')}><Plus size={17} /> Novo cliente</button></div>} /><div className="toolbar"><div className="search-field"><Search size={17} /><input placeholder="Buscar por nome, telefone ou grupo" value={query} onChange={(event) => setQuery(event.target.value)} /></div><button className="button ghost" onClick={() => setOpen((value) => !value)}><Filter size={16} /> Filtros{active > 0 && ` (${active})`} <ChevronDown size={14} /></button></div>{open && <div className="filter-bar"><label>Status<select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}><option value="">Todos</option><option value="active">Em dia</option><option value="warning">Atenção</option><option value="danger">Vencendo</option></select></label><label>Plano<select value={filters.plan} onChange={(event) => setFilters({ ...filters, plan: event.target.value })}><option value="">Todos</option>{planNames.map((name) => <option key={name}>{name}</option>)}</select></label><button className="button ghost" onClick={() => setFilters({ status: '', plan: '' })}>Limpar</button><span className="filter-count">{items.length} de {total} clientes</span></div>}<section className="panel-card table-card"><div className="table-head"><span>CLIENTE</span><span>PLANO</span><span>VENCIMENTO</span><span>VALOR</span><span>STATUS</span><span /></div>{items.map((client) => { const protectedClient = isProtectedPhone(client.phone, protectedNumbers); return <div className="table-row" key={client.id}><div className="table-client"><span className="avatar" style={{ background: client.type === '🔍' ? '#e5f7ee' : '#e9f0ff' }}>{client.type}</span><div><b>{client.name}</b><small>{client.phone} · {client.group}</small></div></div><div><b>{client.plan}</b><small>{client.panel}</small></div><div><b>{dateLabel(client.due)}</b><small>{client.due}</small></div><strong>{money(client.value)}</strong><span className={`pill ${client.status}`}>{client.status === 'active' ? 'Em dia' : client.status === 'warning' ? 'Atenção' : 'Vencendo'}</span><div className="row-actions"><button className="more-button" disabled={protectedClient} title={protectedClient ? 'Número protegido — o sistema não manda mensagem para ele' : 'Enviar mensagem'} onClick={() => sendMessage(client)}><MessageCircle size={18} /></button><button className="more-button" title="Editar dados" onClick={() => editClient(client)}><Pencil size={17} /></button></div></div> })}</section></div> }
function Panels({ items, setModal, editPanel }) { return <div className="page"><Header eyebrow="AUTOMAÇÕES" title="Meus painéis" description="Quando o cliente enviar uma palavra-chave no privado, o bot responde com o painel certo." action={<button className="button primary" onClick={() => setModal('panel')}><Plus size={17} /> Novo painel</button>} /><div className="panel-grid">{items.map((panel) => <div className={`panel-card product-card ${panel.color}`} key={panel.id}><div className="product-top"><span className="product-symbol"><PanelsTopLeft size={20} /></span><button className="more-button" title="Editar painel" onClick={() => editPanel(panel)}><MoreHorizontal size={18} /></button></div><h2>{panel.name}</h2><p className="keyword">Palavra-chave: <b>{panel.keyword}</b></p><div className="message-preview">{panel.message}</div><div className="product-footer"><span><Users size={15} /> {panel.clients} clientes</span><button className="link-button" onClick={() => editPanel(panel)}>Editar <ArrowUpRight size={14} /></button></div></div>)}</div></div> }
function Payments({ clients, plans, wa, setToast }) {
  const people = useMemo(() => clients.filter((client) => client.phone && !String(client.phone).endsWith('@g.us')), [clients])
  const [clientId, setClientId] = useState('')
  const [planName, setPlanName] = useState(plans[0]?.name || '')
  const [amount, setAmount] = useState(plans[0]?.value || 30)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [paymentCode, setPaymentCode] = useState('')
  const [transactionId, setTransactionId] = useState('')
  const [status, setStatus] = useState('')
  const client = people.find((item) => String(item.id) === clientId)
  const pickClient = (id) => {
    setClientId(id)
    const found = people.find((item) => String(item.id) === id)
    const plan = plans.find((item) => item.name === found?.plan)
    if (plan) { setPlanName(plan.name); setAmount(plan.value) }
    setPaymentCode(''); setTransactionId(''); setStatus('')
  }
  const pickPlan = (name) => { setPlanName(name); setAmount(plans.find((item) => item.name === name)?.value || amount); setPaymentCode(''); setStatus('') }
  const generatePix = async (thenSend = false) => {
    setLoading(true); setStatus('')
    try {
      const target = client || { name: 'Cliente Checkauto' }
      const response = await fetch(`${API}/api/payments`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: Number(amount), plan: planName, client: { name: target.name, phone: target.phone }, externalReference: `CLIENTE-${target.id || Date.now()}` }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Não foi possível gerar o Pix.')
      setPaymentCode(data.paymentCode); setTransactionId(data.idTransaction); setStatus('Aguardando pagamento'); setToast('Cobrança Pix criada na LofyPay')
      if (thenSend) await sendPix(data.paymentCode)
    } catch (error) { setStatus(error.message) } finally { setLoading(false) }
  }
  const copyCode = async () => { if (!paymentCode) return; try { await navigator.clipboard.writeText(paymentCode); setToast('Código Pix copiado') } catch { setToast('Não consegui copiar automaticamente — selecione e copie o código manualmente') } }
  // Duas mensagens: o aviso e, separado, só o código — assim o cliente copia o "copia e cola" com um toque
  const sendPix = async (code = paymentCode) => {
    if (!client || !code) return
    setSending(true)
    try {
      const to = jidOf(client)
      await call('/api/whatsapp/send', { to, text: `Olá, ${client.name}! Segue o Pix de ${money(Number(amount))} (plano ${planName}). Copie o código da próxima mensagem e cole no app do seu banco (Pix copia e cola). 🙏` })
      await call('/api/whatsapp/send', { to, text: code })
      setToast(`Pix enviado para ${client.name}`)
    } catch (error) { setToast(error.message) } finally { setSending(false) }
  }
  return <div className="page"><Header eyebrow="FINANCEIRO" title="Cobranças & Pix" description="Crie uma cobrança, envie o Pix e registre o comprovante do cliente." action={<button className="button primary" onClick={() => generatePix(false)} disabled={loading}><Plus size={17} /> {loading ? 'Gerando...' : 'Gerar cobrança'}</button>} /><section className="finance-grid"><div className="pix-card"><div className="pix-top"><span>PIX COPIA E COLA</span><CircleDollarSign size={20} /></div><label className="field"><span>Cliente</span><select value={clientId} onChange={(event) => pickClient(event.target.value)}><option value="">Selecione o cliente…</option>{people.map((item) => <option key={item.id} value={String(item.id)}>{item.name} · {item.phone}</option>)}</select></label><label className="field"><span>Plano</span><select value={planName} onChange={(event) => pickPlan(event.target.value)}>{plans.map((item) => <option key={item.name} value={item.name}>{item.name} · {money(item.value)}</option>)}</select></label><h2>{money(Number(amount))}</h2><p>{planName} · vencimento em 30 dias</p><div className="pix-code">{paymentCode || 'Escolha o cliente e o plano e clique em “Gerar cobrança” para criar um Pix real na LofyPay.'}</div>{paymentCode ? <div className="modal-actions"><button className="button light" onClick={copyCode}>Copiar código <ArrowUpRight size={15} /></button><button className="button light" onClick={() => sendPix()} disabled={!client || sending || wa?.status !== 'connected'} title={!client ? 'Selecione um cliente para enviar' : wa?.status !== 'connected' ? 'WhatsApp desconectado' : ''}>{sending ? 'Enviando…' : 'Enviar no WhatsApp'} <MessageCircle size={15} /></button></div> : <div className="modal-actions"><button className="button light" onClick={() => generatePix(true)} disabled={loading || sending || !client || wa?.status !== 'connected'} title={!client ? 'Selecione um cliente' : wa?.status !== 'connected' ? 'WhatsApp desconectado' : ''}>{loading || sending ? 'Enviando…' : 'Gerar e enviar ao cliente'} <MessageCircle size={15} /></button><button className="button light" onClick={() => generatePix(false)} disabled={loading}>Só gerar <ArrowUpRight size={15} /></button></div>}{status && <small className="payment-status">{status}{transactionId && ` · ${transactionId}`}</small>}</div><div className="panel-card finance-summary"><span className="eyebrow">CICLO ATUAL</span><h2>{money(clients.reduce((sum, client) => sum + client.value, 0))}</h2><p>em cobranças previstas</p><div className="progress"><i style={{ width: '68%' }} /></div><div className="summary-line"><span><i className="dot green" /> Recebido</span><b>68%</b></div><div className="summary-line"><span><i className="dot yellow" /> Aguardando</span><b>32%</b></div></div></section><RenewalRequests setToast={setToast} /><Cashout setToast={setToast} /></div> }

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
    <span className="eyebrow">CASHOUT</span>
    <h2 style={{ fontSize: 19, margin: '10px 0 3px' }}><Banknote size={18} /> Sacar saldo via Pix</h2>
    <p>Envie para qualquer chave Pix a partir do seu saldo disponível na LofyPay.</p>
    {/* A LofyPay não tem endpoint de saldo na API (só no painel deles, em Financeiro) — isso aqui é uma
        estimativa nossa: Pix confirmados menos saques já aceitos. Deixa isso bem claro pra não confundir com o valor oficial. */}
    {balance && <div style={{ background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 10, padding: '14px 16px', margin: '4px 0 16px' }}>
      <span className="eyebrow">SALDO ESTIMADO (não é o valor oficial da LofyPay)</span>
      <h3 style={{ margin: '6px 0 3px', fontSize: 23, fontFamily: 'Manrope, sans-serif', fontWeight: 800 }}>{money(balance.estimated)}</h3>
      <p style={{ margin: 0, color: 'var(--muted)', fontSize: 10 }}>{money(balance.received)} recebido − {money(balance.withdrawn)} sacado · não inclui taxas da LofyPay nem prazo de liquidação — confira o valor oficial em Financeiro no painel deles antes de sacar</p>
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
      <p className="eyebrow" style={{ marginBottom: 10 }}>ÚLTIMOS SAQUES</p>
      {items.slice(0, 8).map((item, index) => <div className="summary-line" key={item.withdrawalId || item.id || index}><span><i className={`dot ${item.ok === false ? 'danger' : 'green'}`} /> {item.name} · {item.keypix}</span><b>{money(item.amount)} · {cashoutStatus(item)}</b></div>)}
    </div>}
  </section>
}
function Receipts({ clients }) { return <div className="page"><Header eyebrow="ARQUIVOS" title="Comprovantes" description="Imagens recebidas e vinculadas aos pagamentos dos clientes." action={<label className="button primary upload-button"><FileImage size={17} /> Enviar comprovante<input type="file" accept="image/*" /></label>} /><div className="receipt-grid">{clients.map((client, index) => <div className="panel-card receipt-card" key={client.id}><div className={`receipt-image receipt-${index}`}><FileImage size={24} /><span>prévia da imagem</span></div><div className="receipt-info"><div><b>{client.name}</b><small>{dateLabel(client.due)} · {money(client.value)}</small></div><span className="pill active">Conferido</span></div></div>)}</div></div> }
function Modal({ title, close, wide, children }) { return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && close()}><div className={`modal ${wide ? 'wide' : ''}`}><div className="modal-heading"><div><p className="eyebrow">CADASTRO</p><h2>{title}</h2></div><button className="icon-button" onClick={close}><X size={19} /></button></div>{children}</div></div> }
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
    <label>WhatsApp<input name="phone" required defaultValue={client?.phone} onChange={(event) => setTyped(event.target.value)} placeholder="Qualquer formato: (94) 99128-7627" />{existing && <span className="presence existing">⚠️ Este número já está cadastrado: <b>{existing.name}</b> · {existing.plan}{existing.plan !== 'Parceiro' && existing.due ? ` · vence ${new Date(`${existing.due}T12:00:00`).toLocaleDateString('pt-BR')}` : ''}. {openExisting && <button type="button" className="link-button" onClick={() => openExisting(existing)}>Editar este cliente</button>}</span>}<GroupPresence phone={typed} /></label>
    <label className="full">Grupos (marque todos que o cliente tem acesso)<div className="group-checks">{groups.map((group) => <label key={group.id}><input type="checkbox" name="group" value={group.name} defaultChecked={currentGroups.has(group.name)} /> {group.name}</label>)}{groups.length === 0 && <small>Nenhum grupo cadastrado ainda — vá em "Grupos monitorados" pra adicionar.</small>}</div></label>
    <label>Plano<select name="plan" value={plan} onChange={(event) => { setPlan(event.target.value); setValue(planByName(plans, event.target.value).value) }}>{options.map((item) => <option key={item.name} value={item.name}>{item.type} {item.name}{plans.includes(item) && ` · ${money(item.value)}`}</option>)}</select></label>
    {/* Parceiro não paga mensalidade nem tem vencimento — por isso esses 2 campos somem quando esse plano está selecionado (nem entram no formulário) */}
    {plan !== 'Parceiro' && <label>Valor mensal<input name="value" required type="number" min="0" step="0.01" value={value} onChange={(event) => setValue(event.target.value)} /></label>}
    {plan !== 'Parceiro' && <label className="full">Data de vencimento<input name="due" required type="date" defaultValue={client?.due || '2026-10-21'} /></label>}
    {plan === 'Parceiro' && <p className="full" style={{ color: 'var(--muted)', fontSize: 11, margin: 0 }}>Parceiro não paga mensalidade e não tem data de vencimento — não gera cobrança nem renovação automática.</p>}
    {referrerName ? <p className="full" style={{ color: 'var(--muted)', fontSize: 11, margin: 0 }}>Indicado por <b>{referrerName}</b> (o bônus de +1 mês já foi dado).</p>
      : <label className="full">Indicado por (opcional — quem indicou ganha +1 mês)<select name="referredBy" defaultValue=""><option value="">Ninguém</option>{clients.filter((item) => item.plan !== 'Parceiro' && item.id !== client?.id && String(item.due).slice(0, 4) < '2090').map((item) => <option key={item.id} value={item.id}>{item.name} · {item.plan}</option>)}</select></label>}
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
function PlansForm({ submit, plans, close }) { return <form className="form-grid" onSubmit={submit}>{plans.map((plan) => <label key={plan.name}>{plan.type} {plan.name} (R$)<input name={plan.name} required type="number" min="0" step="0.01" defaultValue={plan.value} /></label>)}<label className="full"><span><input type="checkbox" name="applyAll" /> Aplicar o novo valor também aos clientes que já estão nesses planos</span></label><div className="modal-actions"><button type="button" className="button ghost" onClick={close}>Cancelar</button><button className="button primary" type="submit"><Check size={16} /> Salvar valores</button></div></form> }
export default App
