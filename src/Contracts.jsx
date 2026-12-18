import { useCallback, useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { call } from './Messaging.jsx'

const flow = ['Sem contrato ou vencido', 'É notificado no grupo (marcação oculta)', 'Grupo fecha', 'Vai ao seu privado e escreve "renovar"', 'Pix pago e reconhecido', 'Já no grupo? Vira admin. Se não, recebe o link (ou é aprovado) e entra']
const actionLabel = {
  mention: 'marcou no grupo', close: 'fechou o grupo', demote: 'tirou o admin de', private: 'avisou no privado', released: 'liberou e avisou', promote: 'deixou como admin', reopen: 'reabriu o grupo',
  invited: 'mandou o link do grupo para', approved: 'autorizou a entrada de', joined: 'liberou e deu admin a', expired: 'desistiu de convidar (14 dias sem entrar)', error: 'falhou ao processar',
  autoApprove: 'aprovou o pedido de entrada de', pendingList: 'não consegui ver os pedidos pendentes de',
  wrongPlan: 'avisou sobre o plano de', aguardando: 'aguardando antes de tirar o admin de (fora da lista há pouco tempo):', offer: 'ofereceu o serviço a',
}
const kindLabel = { none: 'não é cliente', noplan: 'sem plano', expired: 'vencido', wrongPlan: 'plano não cobre este grupo' }

function Toggle({ checked, onChange, label, disabled }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`toggle ${checked ? 'on' : ''}`} onClick={onChange}><i /></button>
}

const defaultGroup = { enabled: false, promoteActive: true, reopen: false, offerNonClients: false, offerRequireUsage: true }

export function ContractMonitor({ groups, wa }) {
  const [info, setInfo] = useState(null)
  const [messages, setMessages] = useState(null)
  const [remind, setRemind] = useState(24)
  const [delay, setDelay] = useState({ min: 25, max: 60 })
  const [offerLimit, setOfferLimit] = useState(30)
  const [commands, setCommands] = useState({ prefixes: '/ ! . #', keywords: '' })
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const load = useCallback(async () => {
    try {
      const data = await call('/api/contracts')
      setInfo(data)
      setMessages((current) => current || data.config.messages)
      setRemind((current) => (messages ? current : data.config.remindHours))
      setDelay((current) => (messages ? current : data.config.messageDelay))
      setOfferLimit((current) => (messages ? current : data.config.offerDailyLimit || 30))
      setCommands((current) => (messages ? current : data.config.commands || current))
    } catch { setInfo(null) }
  }, [messages])
  useEffect(() => { load(); const timer = setInterval(load, 4000); return () => clearInterval(timer) }, [load])

  if (!info) return <section className="panel-card contract-card"><h2>Monitoramento de contratos</h2><p className="hint">Servidor offline. Rode <b>npm start</b> e recarregue a página.</p></section>

  const save = async (config) => { setError(''); try { setInfo(await call('/api/contracts/config', config)) } catch (failure) { setError(failure.message) } }
  const configWith = (patch) => ({ ...info.config, messages: messages || info.config.messages, remindHours: Number(remind) || 24, messageDelay: { min: Number(delay.min) || 25, max: Number(delay.max) || 60 }, offerDailyLimit: Number(offerLimit) || 30, commands, ...patch })
  const setGroup = (identifier, patch) => save(configWith({ groups: { ...info.config.groups, [identifier]: { ...defaultGroup, ...info.config.groups[identifier], ...patch } } }))
  const toggle = (group) => {
    const current = info.config.groups[group.identifier]?.enabled
    if (!current && !window.confirm(`Ligar o monitoramento de contratos em "${group.name}"?\n\nO sistema vai marcar quem está sem contrato ativo, fechar o grupo para mensagens e deixar como admin só quem está com contrato em dia.\n\nRecomendo clicar em "Simular" antes.`)) return
    setGroup(group.identifier, { enabled: !current })
  }
  const run = async (dryRun) => { setError(''); try { setInfo(await call('/api/contracts/run', { dryRun })) } catch (failure) { setError(failure.message) } }
  const saveMessages = async () => { await save(configWith({})); setSaved(true); setTimeout(() => setSaved(false), 2000) }

  const missing = info.missing
  const runMissing = async (dryRun) => { setError(''); try { setInfo(await call('/api/contracts/missing/run', { dryRun })) } catch (failure) { setError(failure.message) } }
  const toggleMissing = () => {
    if (!info.config.missingInvite && !window.confirm('Ligar o aviso de "pago fora do grupo"?\n\nO sistema confere a cada 30 minutos quem está com o plano em dia e não está no grupo do plano, e manda o link do grupo no privado (no máximo uma vez a cada 7 dias por pessoa, 2 vezes no total e até o limite diário).\n\nRecomendo clicar em "Simular" antes.')) return
    save(configWith({ missingInvite: !info.config.missingInvite }))
  }

  const eligible = groups.filter((group) => String(group.identifier).endsWith('@g.us'))
  const anyOn = eligible.some((group) => info.config.groups[group.identifier]?.enabled)
  const { status } = info

  return <section className="panel-card contract-card">
    <div className="contract-head">
      <div><h2>Monitoramento de contratos</h2><p className="hint">Cuida dos grupos sozinho. Nos grupos que você ligar, quem está sem plano ativo é avisado, perde o admin e o grupo fecha para mensagens. Quem paga o Pix é liberado na hora.</p><details className="contract-line"><summary>Como funciona em detalhes</summary><ul><li><b>Quem pagou e já está no grupo:</b> vira admin.</li><li><b>Quem pagou e ainda não está no grupo:</b> recebe o link e é liberado assim que entrar.</li><li><b>Grupo com aprovação para entrar:</b> os pedidos de clientes em dia são aprovados sozinhos (WhatsApp → Config. do grupo → Aprovar novos membros).</li><li><b>Qual plano vale para qual grupo</b> (pelo nome do grupo): <b>Sawney</b> só o grupo Sawney; <b>Placa</b> só o grupo de placas; <b>Sawney + Placa</b> os dois; <b>Painel</b> todos.</li><li><b>Plano que não cobre o grupo</b> (ex.: só Sawney dentro do grupo de Placa): a pessoa só perde o admin. Nenhuma mensagem é enviada.</li></ul></details></div>
      <span className={`state-pill ${anyOn ? 'on' : ''}`}>{anyOn ? 'Ativo' : 'Desligado'}</span>
    </div>

    <ol className="flow">{flow.map((step, index) => <li key={step}><b>{index + 1}</b>{step}</li>)}</ol>

    {error && <p className="error">{error}</p>}
    {wa.status !== 'connected' && <p className="error">WhatsApp desconectado. O monitoramento só age com o WhatsApp conectado.</p>}

    <div className="contract-groups">
      {eligible.length === 0 && <p className="hint">Nenhum grupo com ID válido (…@g.us). Adicione um grupo acima.</p>}
      {eligible.map((group) => {
        const config = { ...defaultGroup, ...info.config.groups[group.identifier] }
        const line = status.report.find((entry) => entry.group === group.name)
        return <div className={`contract-row ${config.enabled ? 'on' : ''}`} key={group.id}>
          <div className="contract-row-main">
            <Toggle checked={config.enabled} onChange={() => toggle(group)} label={`Monitorar contratos em ${group.name}`} />
            <div><b>{group.name}</b><small>{config.enabled ? 'Monitorando contratos' : 'Desligado'}</small></div>
            {config.enabled && <div className="contract-options">
              <label><input type="checkbox" checked={config.promoteActive} onChange={(event) => setGroup(group.identifier, { promoteActive: event.target.checked })} /> Clientes em dia viram admin</label>
              <label><input type="checkbox" checked={config.reopen} onChange={(event) => setGroup(group.identifier, { reopen: event.target.checked })} /> Reabrir quando todos regularizarem</label>
              <label><input type="checkbox" checked={config.offerNonClients} onChange={(event) => { if (event.target.checked && !window.confirm('Oferecer o serviço no privado a quem NÃO é cliente deste grupo?\n\nO sistema manda uma mensagem por pessoa, com intervalo entre elas, no máximo uma vez a cada 30 dias por número e respeitando o limite diário. Recomendo clicar em "Simular" antes.')) return; setGroup(group.identifier, { offerNonClients: event.target.checked }) }} /> Oferecer o serviço no privado a quem não é cliente</label>
              {config.offerNonClients && <label><input type="checkbox" checked={config.offerRequireUsage} onChange={(event) => setGroup(group.identifier, { offerRequireUsage: event.target.checked })} /> …só a quem já usou os comandos do bot no grupo</label>}
            </div>}
          </div>
          {line && (line.warning ? <p className="error">{line.warning}</p> : <p className="contract-line">{status.dryRun ? 'Simulação: ' : ''}{line.violators} sem contrato ativo · {line.mentioned} {status.dryRun ? 'seriam marcados' : 'marcados'} · {line.closed ? 'grupo fechado' : 'grupo já estava fechado ou sem irregulares'} · {line.demoted} admins removidos · {line.promoted} viraram admin · {line.released} liberados{line.offered ? ` · ${line.offered} ${status.dryRun ? 'receberiam' : 'receberam'} a oferta do serviço` : ''}{line.offerNoUsage ? ` · ${line.offerNoUsage} ainda não usaram os comandos (sem oferta)` : ''}{line.offerCapped ? ' · limite diário de ofertas atingido' : ''}{line.wrongPlan ? ` · ${line.wrongPlan} com plano que não cobre este grupo (só sem admin, sem mensagem)` : ''}{line.autoApproved ? ` · ${line.autoApproved} pedido${line.autoApproved > 1 ? 's' : ''} de entrada aprovado${line.autoApproved > 1 ? 's' : ''} sozinho` : ''}{line.failed ? ` · ${line.failed} falhas` : ''}{line.unresolved ? ` · ${line.unresolved} com número oculto (não mexidos)` : ''}{line.names?.length > 0 && <details><summary>Ver quem está irregular</summary><ul>{line.names.map((name, index) => <li key={index}>{name}</li>)}</ul></details>}{line.wrongPlanNames?.length > 0 && <details><summary>Ver quem tem plano diferente deste grupo</summary><ul>{line.wrongPlanNames.map((name, index) => <li key={index}>{name}</li>)}</ul></details>}</p>)}
        </div>
      })}
    </div>

    <div className="admin-actions">
      <button className="button ghost" disabled={status.running || !anyOn} onClick={() => run(true)}>Simular (não altera nada)</button>
      <button className="button primary" disabled={status.running || !anyOn || wa.status !== 'connected'} onClick={() => window.confirm('Rodar agora? Isso marca pessoas, fecha grupos e muda admins de verdade.') && run(false)}>Rodar agora</button>
      <span className="hint">{status.running ? 'Rodando…' : status.lastRun ? `Última verificação: ${new Date(status.lastRun).toLocaleString('pt-BR')}${status.dryRun ? ' (simulação)' : ''}` : 'Ainda não rodou.'} · confere sozinho a cada 10 minutos e na hora em que um Pix é confirmado</span>
    </div>

    <div className={`contract-row ${info.config.missingInvite ? 'on' : ''}`}>
      <div className="contract-row-main">
        <Toggle checked={Boolean(info.config.missingInvite)} onChange={toggleMissing} label="Avisar quem pagou e não está no grupo do plano" />
        <div><b>Pago, mas fora do grupo do plano</b><small>{info.config.missingInvite ? 'Ligado: confere a cada 30 minutos' : 'Desligado'} · manda o link do grupo no privado e avisa que a pessoa ainda não entrou</small></div>
        <div className="contract-options">
          <label>Máximo de avisos por dia (24h) <input type="number" min="1" max="100" style={{ width: 70 }} defaultValue={info.config.missingDailyLimit || 20} onBlur={(event) => Number(event.target.value) !== info.config.missingDailyLimit && save(configWith({ missingDailyLimit: Number(event.target.value) || 20 }))} /></label>
          <small className="hint">Vale para Sawney, Placa e Sawney + Placa, nos grupos em "Monitorando". Cada pessoa recebe no máximo 2 avisos (com 7 dias entre eles).</small>
        </div>
      </div>
      <div className="admin-actions">
        <button className="button ghost" disabled={missing.running || wa.status !== 'connected'} onClick={() => runMissing(true)}>Simular (não envia nada)</button>
        <button className="button primary" disabled={missing.running || wa.status !== 'connected'} onClick={() => window.confirm('Verificar agora e enviar o link do grupo a quem estiver fora? Respeita o limite diário.') && runMissing(false)}>Verificar e avisar agora</button>
        <span className="hint">{missing.running ? 'Conferindo…' : missing.lastRun ? `Última conferência: ${new Date(missing.lastRun).toLocaleString('pt-BR')}${missing.dryRun ? ' (simulação)' : ''}` : 'Ainda não rodou.'}</span>
      </div>
      {missing.lastRun && <p className="contract-line">{missing.dryRun ? 'Simulação: ' : ''}{missing.queued} {missing.dryRun ? 'receberiam' : 'na fila para receber'} o link{missing.capped ? ` · ${missing.capped} esperam o limite diário` : ''}{missing.error ? ` · erro: ${missing.error}` : ''}
        {missing.names?.length > 0 && <details><summary>Ver quem está pago e fora do grupo</summary><ul>{missing.names.map((name, index) => <li key={index}>{name}</li>)}</ul></details>}
        {missing.unknownPlan?.length > 0 && <details><summary>{missing.unknownPlan.length} em dia com plano sem grupo definido (não conferidos)</summary><ul>{missing.unknownPlan.map((name, index) => <li key={index}>{name}</li>)}</ul></details>}
        {missing.warnings?.length > 0 && <details open><summary>Avisos</summary><ul>{missing.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
      </p>}
    </div>

    {info.joins.length > 0 && <div className="contract-joins">
      <b>Aguardando entrar no grupo ({info.joins.length})</b>
      <ul>{info.joins.map((join, index) => <li key={index}>{join.name} · {join.group} · {join.invited ? 'link enviado' : 'convidando…'} · desde {new Date(join.since).toLocaleString('pt-BR')}</li>)}</ul>
    </div>}

    {status.log.length > 0 && <div className="send-log">{[...status.log].reverse().slice(0, 25).map((entry, index) => <div key={index} className={entry.error ? 'bad' : 'ok'}>{entry.dryRun ? '[simulação] ' : ''}{actionLabel[entry.action]}{entry.count ? ` ${entry.count} pessoa${entry.count > 1 ? 's' : ''}` : ''}{entry.name ? ` ${entry.name}` : ''}{entry.kind ? ` (${kindLabel[entry.kind]})` : ''} · {entry.group}{entry.error && ` — ${entry.error}`}</div>)}</div>}

    <details className="contract-messages">
      <summary>Mensagens e tempo entre avisos</summary>
      {messages && <div className="message-form">
        <label className="field">Mensagem no grupo (marcação oculta: só quem está irregular é notificado)<textarea rows={8} value={messages.mention} onChange={(event) => setMessages({ ...messages, mention: event.target.value })} /><small className="hint">A marcação é invisível: a pessoa recebe a notificação, mas nenhum nome ou número aparece na mensagem. Use {'{contato}'} para o link do seu privado.</small></label>
        <label className="field">Aviso privado a quem perdeu o admin por vencimento<textarea rows={5} value={messages.private} onChange={(event) => setMessages({ ...messages, private: event.target.value })} /><small className="hint">Use {'{nome}'}, {'{vencimento}'} e {'{grupo}'}.</small></label>
        <label className="field">Aviso privado quando o pagamento é reconhecido e a pessoa é liberada<textarea rows={4} value={messages.released} onChange={(event) => setMessages({ ...messages, released: event.target.value })} /><small className="hint">Use {'{nome}'}, {'{vencimento}'} (novo) e {'{grupo}'}.</small></label>
        <label className="field">Oferta a quem não é cliente (só vai para grupos com a opção "Oferecer o serviço" ligada)<textarea rows={11} value={messages.offer} onChange={(event) => setMessages({ ...messages, offer: event.target.value })} /><small className="hint">Use {'{saudacao}'} (muda a cada envio: Olá!, Oi!…), {'{grupo}'}, {'{planos}'} (lista de planos e valores cadastrados) e {'{contato}'}. Quem responder "ativar", "valor" ou "quanto" recebe o menu de planos e o Pix do robô.</small></label>
        <label className="field">Comandos do bot que contam como "usou" (para a oferta a não clientes)<input value={commands.prefixes} onChange={(event) => setCommands({ ...commands, prefixes: event.target.value })} placeholder="/ ! . #" /><small className="hint">Prefixos: a mensagem começa com um deles seguido de letra ou número (ex.: /placa ABC1234).</small></label>
        <label className="field">Palavras-chave no começo da mensagem<input value={commands.keywords} onChange={(event) => setCommands({ ...commands, keywords: event.target.value })} placeholder="cpf, placa, nome, telefone" /><small className="hint">Ex.: "cpf 123.456.789-00" conta como uso. Só vale a partir do momento em que o recurso foi ligado: o sistema não enxerga o histórico antigo do grupo.</small></label>
        <label className="field">Máximo de ofertas a não clientes por dia (24h)<input type="number" min="1" max="200" value={offerLimit} onChange={(event) => setOfferLimit(event.target.value)} /><small className="hint">Cada pessoa recebe a oferta uma vez a cada 30 dias. O que passar do limite espera para o dia seguinte. Use o delay abaixo para espaçar cada envio.</small></label>
        <label className="field">Mensagem privada com o link, para quem pagou mas ainda não está no grupo<textarea rows={4} value={messages.invite} onChange={(event) => setMessages({ ...messages, invite: event.target.value })} /><small className="hint">Use {'{nome}'}, {'{grupo}'} e {'{link}'}.</small></label>
        <label className="field">Mensagem para quem está com o plano em dia, mas ainda não está no grupo (pago fora do grupo)<textarea rows={5} value={messages.missing} onChange={(event) => setMessages({ ...messages, missing: event.target.value })} /><small className="hint">Use {'{nome}'}, {'{plano}'}, {'{vencimento}'}, {'{grupo}'} e {'{link}'}.</small></label>
        <label className="field">Aviso no grupo quando essa pessoa entra (mostra o nome, ao contrário do aviso de irregulares)<textarea rows={3} value={messages.welcome} onChange={(event) => setMessages({ ...messages, welcome: event.target.value })} /><small className="hint">Use {'{grupo}'} e {'{mencao}'} (marca a pessoa pelo nome).</small></label>
        <label className="field">Marcar de novo quem continua irregular a cada quantas horas?<input type="number" min="1" max="168" value={remind} onChange={(event) => setRemind(event.target.value)} /></label>
        <div className="form-row">
          <label>Delay mínimo entre mensagens privadas (s)<input type="number" min="5" value={delay.min} onChange={(event) => setDelay({ ...delay, min: event.target.value })} /></label>
          <label>Delay máximo entre mensagens privadas (s)<input type="number" min="5" value={delay.max} onChange={(event) => setDelay({ ...delay, max: event.target.value })} /></label>
        </div>
        {Number(delay.min) < 15 && <p className="error">Intervalos curtos aumentam o risco de banimento do número.</p>}
        <small className="hint">A cada aviso de vencimento ou liberação enviado no privado, o sistema sorteia um tempo entre esses dois valores antes de mandar o próximo. Vale para todos os grupos monitorados juntos.</small>
        <div className="modal-actions"><button className="button primary" onClick={saveMessages}><Check size={16} /> {saved ? 'Salvo ✔' : 'Salvar mensagens'}</button></div>
      </div>}
    </details>
  </section>
}

const clock = (seconds) => { const s = Math.max(0, seconds); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); return `${h ? `${h}h ` : ''}${String(m).padStart(h ? 2 : 1, '0')}min ${String(s % 60).padStart(2, '0')}s` }

// Teste grátis: libera um número por alguns minutos em todos os grupos monitorados
export function FreeTrials({ clients = [], wa }) {
  const [info, setInfo] = useState(null)
  const [clientId, setClientId] = useState('')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [minutes, setMinutes] = useState('30')
  const [custom, setCustom] = useState('')
  const [notify, setNotify] = useState(true)
  const [invite, setInvite] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const load = useCallback(async () => { try { setInfo(await call('/api/trials')) } catch { setInfo(null) } }, [])
  useEffect(() => { const first = setTimeout(load, 0); const timer = setInterval(load, 5000); return () => { clearTimeout(first); clearInterval(timer) } }, [load])
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer) }, [])

  const people = clients.filter((client) => client.phone && !String(client.phone).endsWith('@g.us'))
  const pick = (id) => { setClientId(id); const found = people.find((item) => String(item.id) === id); if (found) { setName(found.name || ''); setPhone(found.phone || '') } else { setName(''); setPhone('') } }
  const start = async (event) => {
    event.preventDefault()
    setBusy(true); setError(''); setDone('')
    try {
      const length = minutes === 'other' ? Number(custom) : Number(minutes)
      setInfo(await call('/api/trials', { phone, name, minutes: length, notify, invite }))
      setDone(`Teste liberado para ${name || phone}. Em instantes ele vira admin nos grupos onde já está.`)
      setClientId(''); setName(''); setPhone('')
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  const stop = async (trial) => {
    if (!window.confirm(`Encerrar agora o teste de ${trial.name}? Ele perde o admin nos grupos.`)) return
    try { setInfo(await call(`/api/trials/${trial.key}/cancel`, {})) } catch (failure) { setError(failure.message) }
  }

  if (!info) return null
  return <section className="panel-card contract-card">
    <div className="contract-head"><div><h2>Teste grátis</h2><p className="hint">Libere uma pessoa por alguns minutos ou horas em <b>todos os grupos monitorados</b>, mesmo com o grupo fechado. Enquanto o teste vale, ela vira admin e consegue usar os grupos. Quando acaba, o sistema tira o admin dela e avisa que o teste terminou.</p></div></div>
    {wa.status !== 'connected' && <p className="error">WhatsApp desconectado. O teste só é aplicado nos grupos com o WhatsApp conectado.</p>}
    <form className="message-form" onSubmit={start}>
      <div className="form-row">
        <label>Cliente já cadastrado (opcional)<select value={clientId} onChange={(event) => pick(event.target.value)}><option value="">Outra pessoa (digitar o número)</option>{people.map((item) => <option key={item.id} value={String(item.id)}>{item.name} · {item.phone}</option>)}</select></label>
        <label>Nome<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nome da pessoa" /></label>
        <label>WhatsApp<input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="(11) 99999-9999" required /></label>
      </div>
      <div className="form-row">
        <label>Duração<select value={minutes} onChange={(event) => setMinutes(event.target.value)}><option value="15">15 minutos</option><option value="30">30 minutos</option><option value="60">1 hora</option><option value="120">2 horas</option><option value="180">3 horas</option><option value="other">Outro tempo…</option></select></label>
        {minutes === 'other' && <label>Minutos (5 a 1440)<input type="number" min="5" max="1440" value={custom} onChange={(event) => setCustom(event.target.value)} required /></label>}
      </div>
      <label className="limit-row"><input type="checkbox" checked={notify} onChange={(event) => setNotify(event.target.checked)} /> Avisar a pessoa no WhatsApp quando o teste começar e quando terminar</label>
      <label className="limit-row"><input type="checkbox" checked={invite} onChange={(event) => setInvite(event.target.checked)} /> Mandar o link dos grupos em que ela ainda não está</label>
      {error && <p className="error">{error}</p>}
      {done && <p className="hint">{done}</p>}
      <div className="modal-actions" style={{ justifyContent: 'flex-start' }}><button className="button primary" type="submit" disabled={busy || !phone.trim()}>{busy ? 'Liberando…' : 'Liberar teste grátis'}</button></div>
    </form>
    {info.active.length > 0 && <div className="contract-groups">
      <b>Testes valendo agora</b>
      {info.active.map((trial) => <div className="contract-row on" key={trial.key}><div className="contract-row-main"><div><b>{trial.name}</b><small>+{trial.phone} · termina em {clock(Math.round((trial.expiresAt - now) / 1000))}</small></div><div className="contract-options"><button type="button" className="button ghost danger" style={{ marginRight: 0 }} onClick={() => stop(trial)}>Encerrar agora</button></div></div></div>)}
    </div>}
    {info.recent.length > 0 && <div className="contract-joins"><b>Últimos testes encerrados</b><ul>{info.recent.map((item) => <li key={item.key + item.endedAt}>{item.name} (+{item.phone}) · {new Date(item.endedAt).toLocaleString('pt-BR')} · {item.minutes} min</li>)}</ul></div>}
  </section>
}
