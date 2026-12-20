import { useEffect, useRef, useState } from 'react'
import { Image as ImageIcon, Megaphone, Send, Video as VideoIcon, X } from 'lucide-react'
import { call } from './Messaging.jsx'

const mentionOptions = [
  { id: 'none', label: 'Sem marcação' },
  { id: 'all', label: 'Marcar todos' },
  { id: 'noAdmins', label: 'Marcar todos menos admins' },
]

const groupScopeOptions = [
  { id: 'all', label: 'Todos' },
  { id: 'open', label: 'Somente abertos' },
  { id: 'closed', label: 'Fechados — bot é admin' },
  { id: 'blocked', label: 'Fechados — sem admin' },
]

function Toggle({ checked, onChange, label }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`toggle ${checked ? 'on' : ''}`} onClick={onChange}><i /></button>
}

const duration = (seconds) => seconds >= 3600 ? `${Math.floor(seconds / 3600)}h ${Math.round((seconds % 3600) / 60)}min` : `${Math.max(1, Math.round(seconds / 60))} min`

export function Broadcast({ wa }) {
  const [groups, setGroups] = useState(null)
  const [ignored, setIgnoredState] = useState(new Set())
  const [loading, setLoading] = useState(false)
  const [text, setText] = useState('')
  const [media, setMedia] = useState(null)
  const [mentionMode, setMentionMode] = useState('none')
  const [groupScope, setGroupScope] = useState('all')
  const [delay, setDelay] = useState({ min: 20, max: 45 })
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const [mediaError, setMediaError] = useState('')
  const now = useTick(status?.running)

  useEffect(() => { call('/api/broadcast/delay').then(setDelay).catch(() => {}) }, [])
  useEffect(() => {
    const load = async () => { try { setStatus(await call('/api/broadcast/status')) } catch { /* servidor offline */ } }
    load()
    const timer = setInterval(load, 2000)
    return () => clearInterval(timer)
  }, [])

  const loadGroups = async () => {
    setLoading(true); setError('')
    try {
      const list = await call('/api/broadcast/groups')
      setGroups(list)
      setIgnoredState(new Set(list.filter((group) => group.ignored).map((group) => group.identifier)))
    } catch (failure) { setError(failure.message) } finally { setLoading(false) }
  }

  const toggleIgnored = async (identifier) => {
    const next = new Set(ignored)
    if (next.has(identifier)) next.delete(identifier); else next.add(identifier)
    setIgnoredState(next)
    try { await call('/api/broadcast/ignored', { identifiers: [...next] }) } catch (failure) { setError(failure.message) }
  }

  const saveIgnored = async (next) => {
    setIgnoredState(next)
    try { await call('/api/broadcast/ignored', { identifiers: [...next] }) } catch (failure) { setError(failure.message) }
  }

  const matchesScope = (group) => {
    if (groupScope === 'open') return !group.announce
    if (groupScope === 'closed') return Boolean(group.announce && group.isAdmin)
    if (groupScope === 'blocked') return Boolean(group.blocked)
    return true
  }

  const saveDelay = async (patch) => {
    const next = { ...delay, ...patch }
    setDelay(next)
    try { await call('/api/broadcast/delay', next) } catch { /* tenta de novo no próximo ajuste */ }
  }

  const onMedia = (event, type) => {
    const file = event.target.files[0]; event.target.value = ''
    if (!file) return
    const maxSize = type === 'video' ? 10 * 1024 * 1024 : 5 * 1024 * 1024
    if (file.size > maxSize) {
      setMediaError(type === 'video' ? 'O vídeo precisa ter no máximo 10 MB.' : 'A imagem precisa ter no máximo 5 MB.')
      return
    }
    if (type === 'video' && file.type !== 'video/mp4') {
      setMediaError('Envie um vídeo no formato MP4.')
      return
    }
    setMediaError('')
    const reader = new FileReader()
    reader.onload = () => setMedia({ type, data: reader.result })
    reader.onerror = () => setMediaError('Não foi possível ler o arquivo selecionado.')
    reader.readAsDataURL(file)
  }

  const scopedGroups = groups ? groups.filter(matchesScope) : []
  const targets = scopedGroups.filter((group) => !ignored.has(group.identifier))
  const min = Math.max(5, Number(delay.min) || 5)
  const max = Math.max(min, Number(delay.max) || min)
  const estimate = targets.length * ((min + max) / 2)

  const send = async () => {
    setError('')
    if (!window.confirm(`Enviar para ${targets.length} grupos? Tempo estimado: ${duration(estimate)}.`)) return
    try { setStatus(await call('/api/broadcast/send', { text, image: media?.type === 'image' ? media.data : null, video: media?.type === 'video' ? media.data : null, mentionMode, groups: targets, delay: { min, max } })) }
    catch (failure) { setError(failure.message) }
  }
  const cancel = async () => { try { setStatus(await call('/api/broadcast/cancel', {})) } catch (failure) { setError(failure.message) } }

  const abertos = groups?.filter((group) => !group.announce).length || 0
  const fechadosAdmin = groups?.filter((group) => group.announce && group.isAdmin).length || 0
  const bloqueados = groups?.filter((group) => group.blocked).length || 0
  const scopeCounts = { all: groups?.length || 0, open: abertos, closed: fechadosAdmin, blocked: bloqueados }

  const selectScope = () => {
    const next = new Set(ignored)
    scopedGroups.forEach((group) => next.delete(group.identifier))
    saveIgnored(next)
  }

  const clearScope = () => {
    const next = new Set(ignored)
    scopedGroups.forEach((group) => next.add(group.identifier))
    saveIgnored(next)
  }

  return <div className="page">
    <div className="page-heading">
      <div><p className="eyebrow">Divulgação</p><h1>Divulgação em grupos</h1><p className="subheading">Envie o mesmo aviso para vários grupos de uma vez. Aparecem todos os grupos do número conectado, não só os monitorados. Em grupo fechado a mensagem só sai se o número for admin.</p></div>
      <button className="button primary" disabled={loading} onClick={loadGroups}><Megaphone size={16} /> {loading ? 'Buscando…' : groups ? 'Atualizar grupos' : 'Buscar grupos do bot'}</button>
    </div>
    {error && <p className="error">{error}</p>}
    {wa.status !== 'connected' && <p className="error">WhatsApp desconectado. Conecte pelo indicador no topo da página.</p>}

    {groups && <>
      <div className="stat-row">
        <StatTile label="Grupos encontrados" value={groups.length} note={`${ignored.size} ignorado${ignored.size === 1 ? '' : 's'}`} />
        <StatTile label="Abertos" value={abertos} note="qualquer um pode falar" />
        <StatTile label="Fechados (bot é admin)" value={fechadosAdmin} note="ainda recebem a divulgação" />
        <StatTile label="Fechados sem o bot ser admin" value={bloqueados} note="não recebem nada" />
      </div>

      <section className="panel-card contract-card">
        <div className="contract-head">
          <div><h2>Grupos</h2><p className="hint">Filtre por tipo de grupo e desmarque os que não devem receber divulgação. Isso fica salvo para os próximos envios.</p></div>
        </div>
        <div className="segmented broadcast-scopes" aria-label="Filtrar grupos por tipo">
          {groupScopeOptions.map((option) => <button type="button" key={option.id} className={groupScope === option.id ? 'active' : ''} onClick={() => setGroupScope(option.id)}>
            {option.label} <small>{scopeCounts[option.id]}</small>
          </button>)}
        </div>
        <div className="audit-buttons">
          <button type="button" className="button ghost" disabled={!scopedGroups.length} onClick={selectScope}>Selecionar todos desta opção</button>
          <button type="button" className="button ghost" disabled={!scopedGroups.length} onClick={clearScope}>Desmarcar todos desta opção</button>
        </div>
        <div className="broadcast-list">
          {scopedGroups.map((group) => <div className={`contract-row ${ignored.has(group.identifier) ? '' : 'on'}`} key={group.identifier}>
            <div className="contract-row-main">
              <Toggle checked={!ignored.has(group.identifier)} onChange={() => toggleIgnored(group.identifier)} label={`Incluir ${group.name} na divulgação`} />
              <div><b>{group.name}</b><small>{group.size} pessoas · {group.blocked ? 'Fechado — bot não é admin, não recebe' : group.announce ? 'Fechado — bot é admin, recebe' : 'Aberto'}</small></div>
            </div>
          </div>)}
          {!scopedGroups.length && <p className="hint">Nenhum grupo encontrado nesta opção.</p>}
        </div>
      </section>

      <section className="panel-card contract-card">
        <h2>Mensagem</h2>
        <div className="chips">{mentionOptions.map((option) => <button type="button" key={option.id} className={`chip ${mentionMode === option.id ? 'active' : ''}`} onClick={() => setMentionMode(option.id)}>{option.label}</button>)}</div>
        <small className="hint">A marcação é oculta: quem for marcado recebe a notificação, mas nenhum nome ou número aparece na mensagem.</small>
        <textarea rows={6} value={text} onChange={(event) => setText(event.target.value)} placeholder="Escreva a mensagem de divulgação…" />
        {media ? <div className="image-preview">
          {media.type === 'image' ? <img src={media.data} alt="Pré-visualização" /> : <video src={media.data} controls preload="metadata" aria-label="Pré-visualização do vídeo" />}
          <button type="button" className="icon-button" aria-label="Remover mídia" onClick={() => setMedia(null)}><X size={16} /></button>
        </div> : <div className="broadcast-media-actions">
          <label className="button ghost"><ImageIcon size={16} /> Anexar imagem<input type="file" accept="image/*" hidden onChange={(event) => onMedia(event, 'image')} /></label>
          <label className="button ghost"><VideoIcon size={16} /> Anexar vídeo MP4<input type="file" accept="video/mp4" hidden onChange={(event) => onMedia(event, 'video')} /></label>
        </div>}
        {mediaError && <p className="error">{mediaError}</p>}
        <small className="hint">Anexe uma imagem (até 5 MB) ou um vídeo MP4 (até 10 MB).</small>
        <div className="form-row">
          <label>Enviar para<input disabled value={`${targets.length} de ${scopedGroups.length} grupos desta opção`} /></label>
          <label>Delay mínimo entre grupos (s)<input type="number" min="5" value={delay.min} onChange={(event) => saveDelay({ min: event.target.value })} /></label>
          <label>Delay máximo entre grupos (s)<input type="number" min="5" value={delay.max} onChange={(event) => saveDelay({ max: event.target.value })} /></label>
        </div>
        {min < 15 && <p className="error">Intervalos curtos aumentam o risco de banimento do número.</p>}
        <p className="hint">{targets.length} grupos · tempo estimado <b>{duration(estimate)}</b></p>
      </section>

      {status?.total > 0 ? <section className="panel-card contract-card">
        <h2>{status.running ? 'Enviando…' : 'Último envio'}</h2>
        <div className="progress"><i style={{ width: `${((status.sent + status.skipped + status.failed) / status.total) * 100}%` }} /></div>
        <p className="hint"><b>{status.sent + status.skipped + status.failed} de {status.total}</b> · {status.sent} enviados · {status.skipped} pulados (fechados) · {status.failed} falhas{status.running && status.current && <> · agora: {status.current}</>}</p>
        {status.running && status.nextAt && <p className="hint">Próximo grupo em {Math.max(0, Math.round((status.nextAt - now) / 1000))}s</p>}
        <div className="send-log">{[...status.log].reverse().slice(0, 40).map((entry, index) => <div key={index} className={entry.action === 'sent' ? 'ok' : 'bad'}>{entry.action === 'sent' ? '✔' : entry.action === 'skipped' ? '⏭' : '✖'} {entry.group}{entry.mentioned ? ` · ${entry.mentioned} marcados` : ''}{entry.error && ` — ${entry.error}`}</div>)}</div>
        <div className="modal-actions">{status.running && <button className="button ghost" onClick={cancel}>Cancelar envio</button>}</div>
      </section> : null}

      <div className="modal-actions" style={{ marginTop: 0 }}>
        <button className="button primary" disabled={status?.running || !targets.length || wa.status !== 'connected' || (!text.trim() && !media)} onClick={send}><Send size={16} /> Enviar divulgação</button>
      </div>
    </>}
    {!groups && !loading && <p className="hint">Clique em "Buscar grupos do bot" para ver a lista.</p>}
  </div>
}

function StatTile({ label, value, note }) {
  return <div className="stat-tile"><span className="stat-icon"><Megaphone size={18} /></span><div><small>{label}</small><strong>{value}</strong><em>{note}</em></div></div>
}

function useTick(active) {
  const [now, setNow] = useState(Date.now())
  const ref = useRef(null)
  useEffect(() => {
    if (!active) return undefined
    ref.current = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(ref.current)
  }, [active])
  return now
}
