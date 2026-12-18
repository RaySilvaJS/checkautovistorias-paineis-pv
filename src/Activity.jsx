import { useCallback, useEffect, useState } from 'react'
import { Download, Search } from 'lucide-react'
import { call } from './Messaging.jsx'

const categories = [
  { id: '', label: 'Tudo' },
  { id: 'grupos', label: 'Grupos e admins' },
  { id: 'mensagens', label: 'Mensagens' },
  { id: 'pagamentos', label: 'Pagamentos' },
  { id: 'clientes', label: 'Clientes' },
  { id: 'conexao', label: 'Conexão' },
  { id: 'sistema', label: 'Sistema' },
  { id: 'erro', label: 'Erros' },
]
const categoryName = Object.fromEntries(categories.map((item) => [item.id, item.label]))
const timeText = (at) => new Date(at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function Activity() {
  const [category, setCategory] = useState('')
  const [query, setQuery] = useState('')
  const [live, setLive] = useState(true)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setData(await call(`/api/activity?limit=400&category=${encodeURIComponent(category)}&q=${encodeURIComponent(query)}`))
      setError('')
    } catch (failure) { setError(failure.message) }
  }, [category, query])
  useEffect(() => {
    const first = setTimeout(load, 0)
    if (!live) return () => clearTimeout(first)
    const timer = setInterval(load, 4000)
    return () => { clearTimeout(first); clearInterval(timer) }
  }, [load, live])

  const entries = data?.entries || []
  const download = () => {
    const rows = [['Data e hora', 'Tipo', 'O que aconteceu', 'Detalhe', 'Grupo', 'Número', 'Feito por'], ...entries.map((entry) => [timeText(entry.at), categoryName[entry.category] || entry.category, entry.title, entry.detail, entry.groupName || '', entry.who || '', entry.by || ''])]
    const csv = '﻿' + rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(';')).join('\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    link.download = `registro-${new Date().toLocaleDateString('sv-SE')}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return <div className="page">
    <div className="page-heading">
      <div><p className="eyebrow">Registros</p><h1>Registro de atividades</h1><p className="subheading">Tudo que acontece no sistema, em ordem: mudanças de admin nos grupos (e quem fez), mensagens enviadas e recebidas, respostas do robô, pagamentos, alterações em clientes, conexão do WhatsApp e erros.</p></div>
      <div className="heading-actions"><label className="switch"><button type="button" role="switch" aria-checked={live} className={`toggle ${live ? 'on' : ''}`} onClick={() => setLive((value) => !value)}><i /></button>{live ? 'Atualizando sozinho' : 'Pausado'}</label><button className="button ghost" onClick={download} disabled={!entries.length}><Download size={16} /> Baixar planilha</button></div>
    </div>

    <div className="audit-tools" style={{ marginBottom: 14 }}>
      <div className="segmented">{categories.map((item) => <button key={item.id} className={category === item.id ? 'active' : ''} onClick={() => setCategory(item.id)}>{item.label}</button>)}</div>
      <div className="search-field" style={{ maxWidth: 'none', flex: 1, minWidth: 220 }}><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar por nome, número ou palavra…" aria-label="Buscar no registro" /></div>
    </div>

    {error && <p className="error">{error}</p>}
    <section className="panel-card activity-card">
      {!data ? <p className="table-empty">Carregando…</p> : entries.length === 0 ? <p className="table-empty">Nada registrado com esse filtro ainda. O registro começa a partir do momento em que o servidor é iniciado com esta versão.</p>
        : entries.map((entry) => <div key={entry.id} className={`activity-row ${entry.category} ${entry.by === 'outro' ? 'external' : ''}`}>
          <time>{timeText(entry.at)}</time>
          <span className={`tag act-${entry.category}`}>{categoryName[entry.category] || entry.category}</span>
          <div className="activity-text">
            <b>{entry.title}</b>
            {entry.detail && <small>{entry.detail}</small>}
            {(entry.groupName || entry.group) && <small>Grupo: {entry.groupName || entry.group}</small>}
          </div>
        </div>)}
    </section>
    {data && <p className="hint" style={{ marginTop: 10 }}>Mostrando {entries.length} de {data.total} registros guardados (os mais recentes primeiro).</p>}
  </div>
}
