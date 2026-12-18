import { useState } from 'react'
import { Copy, MessageCircle, Pencil, Plus, ShieldAlert, UserX, Users } from 'lucide-react'
import { AdminSync, GroupAudit, ProtectedNumbers } from './Messaging.jsx'
import { ContractMonitor } from './Contracts.jsx'

const segments = [
  { key: 'ok', label: 'Em dia', color: 'var(--ok-dot)' },
  { key: 'soon', label: 'Vencem em breve', color: 'var(--warn-dot)' },
  { key: 'expired', label: 'Vencidos', color: 'var(--bad-dot)' },
  { key: 'notClient', label: 'Não são clientes', color: 'var(--neutral-dot)' },
]

const shortId = (identifier) => String(identifier).replace('@g.us', '')

function StatTile({ icon, label, value, note, tone }) {
  return <div className={`stat-tile ${tone || ''}`}><span className="stat-icon">{icon}</span><div><small>{label}</small><strong>{value}</strong>{note && <em>{note}</em>}</div></div>
}

function Switch({ checked, onChange, label }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`toggle ${checked ? 'on' : ''}`} onClick={onChange}><i /></button>
}

function GroupCard({ group, linked, result, onToggle, onEdit, onOpen, setToast }) {
  const paused = group.state === 'Pausado'
  const total = result?.total || 0
  const others = result ? total - segments.reduce((sum, segment) => sum + result.counts[segment.key], 0) : 0
  const copy = async () => { try { await navigator.clipboard.writeText(group.identifier); setToast('ID do grupo copiado') } catch { /* sem permissão */ } }
  return <article className={`group-tile ${paused ? 'paused' : ''}`}>
    <header>
      <span className="group-avatar">{(group.name || '?').trim().charAt(0).toUpperCase()}</span>
      <div className="group-title"><h3>{group.name}</h3><button type="button" className="id-chip" title="Copiar ID" onClick={copy}>{shortId(group.identifier)} <Copy size={11} /></button></div>
      <div className="group-switch"><Switch checked={!paused} onChange={onToggle} label={paused ? 'Retomar monitoramento' : 'Pausar monitoramento'} /><small>{paused ? 'Pausado' : 'Monitorando'}</small></div>
    </header>
    {result ? <>
      <div className="stack" title={`${total} pessoas`}>{segments.map((segment) => result.counts[segment.key] > 0 && <i key={segment.key} style={{ flex: result.counts[segment.key], background: segment.color }} />)}{others > 0 && <i style={{ flex: others, background: 'var(--line)' }} />}</div>
      <ul className="legend">{segments.map((segment) => <li key={segment.key}><b style={{ background: segment.color }} />{result.counts[segment.key]} <span>{segment.label}</span></li>)}</ul>
      <p className="group-total"><Users size={13} /> {total} pessoas no grupo</p>
    </> : <p className="group-empty">Ainda não sincronizado com o WhatsApp{linked > 0 && ` (${linked} cliente${linked === 1 ? '' : 's'} com esse grupo marcado na ficha)`}.<br /><small>Clique em "Ver quem está no grupo" pra puxar a lista real de quem está dentro — a maioria dos clientes importados não tem o grupo marcado na ficha, então esse número aqui em cima não reflete quem realmente está no grupo.</small></p>}
    <footer><button type="button" className="button ghost" onClick={onOpen}>Ver quem está no grupo</button><button type="button" className="icon-square" title="Editar ou remover" onClick={onEdit}><Pencil size={15} /></button></footer>
  </article>
}

export function Groups({ items, clients, plans, setModal, editGroup, clearGroups, toggleGroup, audit, setAudit, wa, setToast, sendMessage }) {
  const [selected, setSelected] = useState('')
  const readable = (audit?.groups || []).filter((group) => !group.error)
  const sum = (key) => readable.reduce((total, group) => total + group.counts[key], 0)
  const active = items.filter((group) => group.state !== 'Pausado').length
  const open = (name) => { setSelected(name); document.getElementById('auditoria')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }

  return <div className="page">
    <div className="page-heading">
      <div><p className="eyebrow">MONITORAMENTO</p><h1>Grupos monitorados</h1><p className="subheading">Veja de uma vez quem está em dia, quem venceu e quem não é cliente em cada grupo.</p></div>
      <div className="heading-actions">{items.length > 0 && <button className="button ghost danger-text" onClick={clearGroups}>Limpar lista</button>}<button className="button primary" onClick={() => setModal('group')}><Plus size={17} /> Adicionar grupo</button></div>
    </div>

    <div className="stat-row">
      <StatTile icon={<MessageCircle size={18} />} label="Grupos" value={items.length} note={`${active} monitorando${items.length - active ? ` · ${items.length - active} pausado${items.length - active > 1 ? 's' : ''}` : ''}`} tone="blue" />
      <StatTile icon={<Users size={18} />} label="Pessoas nos grupos" value={audit ? readable.reduce((total, group) => total + group.total, 0) : '—'} note={audit ? `${sum('ok')} em dia` : 'gere a lista abaixo'} tone="green" />
      <StatTile icon={<ShieldAlert size={18} />} label="Vencidos dentro dos grupos" value={audit ? sum('expired') : '—'} note={audit ? `${sum('soon')} vencem em breve` : 'gere a lista abaixo'} tone="red" />
      <StatTile icon={<UserX size={18} />} label="Não são clientes" value={audit ? sum('notClient') : '—'} note={audit ? 'número fora da sua lista' : 'gere a lista abaixo'} tone="amber" />
    </div>

    {items.length === 0 ? <div className="panel-card empty-state"><MessageCircle size={28} /><h3>Nenhum grupo monitorado</h3><p>Adicione um grupo colando o link de convite.</p><button className="button primary" onClick={() => setModal('group')}><Plus size={16} /> Adicionar grupo</button></div>
      : <section className="group-grid">{items.map((group) => <GroupCard key={group.id} group={group} setToast={setToast} linked={clients.filter((client) => String(client.group || '').split(',').map((item) => item.trim()).includes(group.name) || client.group === group.identifier).length} result={readable.find((entry) => entry.group === group.name)} onToggle={() => toggleGroup(group)} onEdit={() => editGroup(group)} onOpen={() => open(group.name)} />)}</section>}

    <ProtectedNumbers />
    <ContractMonitor groups={items} wa={wa} />
    <GroupAudit clients={clients} groups={items} plans={plans} onMessage={sendMessage} audit={audit} setAudit={setAudit} selected={selected} setSelected={setSelected} />
    <AdminSync wa={wa} />
  </div>
}
