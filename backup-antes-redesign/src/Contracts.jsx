import { useCallback, useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { call } from './Messaging.jsx'

const flow = ['Sem contrato ou vencido', 'É notificado no grupo (marcação oculta)', 'Grupo fecha', 'Vai ao seu privado e escreve "renovar"', 'Pix pago e reconhecido', 'Já no grupo? Vira admin. Se não, recebe o link (ou é aprovado) e entra']
const actionLabel = {
  mention: 'marcou no grupo', close: 'fechou o grupo', demote: 'tirou o admin de', private: 'avisou no privado', released: 'liberou e avisou', promote: 'deixou como admin', reopen: 'reabriu o grupo',
  invited: 'mandou o link do grupo para', approved: 'autorizou a entrada de', joined: 'liberou e deu admin a', expired: 'desistiu de convidar (14 dias sem entrar)', error: 'falhou ao processar',
  autoApprove: 'aprovou o pedido de entrada de', pendingList: 'não consegui ver os pedidos pendentes de',
  wrongPlan: 'avisou sobre o plano de', offer: 'ofereceu o serviço a',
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

  const eligible = groups.filter((group) => String(group.identifier).endsWith('@g.us'))
  const anyOn = eligible.some((group) => info.config.groups[group.identifier]?.enabled)
  const { status } = info

  return <section className="panel-card contract-card">
    <div className="contract-head">
      <div><h2>Monitoramento de contratos</h2><p className="hint">Nos grupos que você ligar: quem está sem contrato ativo é marcado, o grupo fecha e só clientes em dia ficam como admin. Quando o Pix é pago: se a pessoa já está no grupo, só vira admin; se não está, recebe o link e é liberada assim que entra. Se o grupo exigir aprovação para entrar (WhatsApp → Config. do grupo → Aprovar novos membros), qualquer pedido pendente de quem já é cliente em dia é aprovado sozinho — mesmo quem entrou pelo link do grupo sem passar por aqui.<br /><br />O sistema também sabe qual plano cobre qual grupo pelo nome: <b>Sawney</b> só cobre o grupo com "sawney" no nome, <b>Sawney + Placa</b> cobre os dois, e <b>Painel</b> cobre todos. Quem tem contrato ativo mas o plano não cobre aquele grupo específico (ex.: pagou só Sawney e está no grupo de Placa) não é tratado como "sem contrato": perde o admin e recebe uma mensagem própria explicando que precisa fazer upgrade.</p></div>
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
          {line && (line.warning ? <p className="error">{line.warning}</p> : <p className="contract-line">{status.dryRun ? 'Simulação: ' : ''}{line.violators} sem contrato ativo · {line.mentioned} {status.dryRun ? 'seriam marcados' : 'marcados'} · {line.closed ? 'grupo fechado' : 'grupo já estava fechado ou sem irregulares'} · {line.demoted} admins removidos · {line.promoted} viraram admin · {line.released} liberados{line.offered ? ` · ${line.offered} ${status.dryRun ? 'receberiam' : 'receberam'} a oferta do serviço` : ''}{line.offerNoUsage ? ` · ${line.offerNoUsage} ainda não usaram os comandos (sem oferta)` : ''}{line.offerCapped ? ' · limite diário de ofertas atingido' : ''}{line.wrongPlan ? ` · ${line.wrongPlan} avisado${line.wrongPlan > 1 ? 's' : ''} que o plano não cobre este grupo` : ''}{line.autoApproved ? ` · ${line.autoApproved} pedido${line.autoApproved > 1 ? 's' : ''} de entrada aprovado${line.autoApproved > 1 ? 's' : ''} sozinho` : ''}{line.failed ? ` · ${line.failed} falhas` : ''}{line.unresolved ? ` · ${line.unresolved} com número oculto (não mexidos)` : ''}{line.names?.length > 0 && <details><summary>Ver quem está irregular</summary><ul>{line.names.map((name, index) => <li key={index}>{name}</li>)}</ul></details>}{line.wrongPlanNames?.length > 0 && <details><summary>Ver quem tem plano diferente deste grupo</summary><ul>{line.wrongPlanNames.map((name, index) => <li key={index}>{name}</li>)}</ul></details>}</p>)}
        </div>
      })}
    </div>

    <div className="admin-actions">
      <button className="button ghost" disabled={status.running || !anyOn} onClick={() => run(true)}>Simular (não altera nada)</button>
      <button className="button primary" disabled={status.running || !anyOn || wa.status !== 'connected'} onClick={() => window.confirm('Rodar agora? Isso marca pessoas, fecha grupos e muda admins de verdade.') && run(false)}>Rodar agora</button>
      <span className="hint">{status.running ? 'Rodando…' : status.lastRun ? `Última verificação: ${new Date(status.lastRun).toLocaleString('pt-BR')}${status.dryRun ? ' (simulação)' : ''}` : 'Ainda não rodou.'} · confere sozinho a cada 10 minutos e na hora em que um Pix é confirmado</span>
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
        <label className="field">Aviso privado a quem tem contrato ativo, mas o plano não dá acesso a este grupo (ex.: só Sawney, dentro do grupo de Placa) — tira o admin e pede upgrade<textarea rows={5} value={messages.wrongPlan} onChange={(event) => setMessages({ ...messages, wrongPlan: event.target.value })} /><small className="hint">Use {'{nome}'}, {'{plano}'} (o plano atual da pessoa) e {'{grupo}'}.</small></label>
        <label className="field">Aviso privado quando o pagamento é reconhecido e a pessoa é liberada<textarea rows={4} value={messages.released} onChange={(event) => setMessages({ ...messages, released: event.target.value })} /><small className="hint">Use {'{nome}'}, {'{vencimento}'} (novo) e {'{grupo}'}.</small></label>
        <label className="field">Oferta a quem não é cliente (só vai para grupos com a opção "Oferecer o serviço" ligada)<textarea rows={11} value={messages.offer} onChange={(event) => setMessages({ ...messages, offer: event.target.value })} /><small className="hint">Use {'{saudacao}'} (muda a cada envio: Olá!, Oi!…), {'{grupo}'}, {'{planos}'} (lista de planos e valores cadastrados) e {'{contato}'}. Quem responder "ativar", "valor" ou "quanto" recebe o menu de planos e o Pix do robô.</small></label>
        <label className="field">Comandos do bot que contam como "usou" (para a oferta a não clientes)<input value={commands.prefixes} onChange={(event) => setCommands({ ...commands, prefixes: event.target.value })} placeholder="/ ! . #" /><small className="hint">Prefixos: a mensagem começa com um deles seguido de letra ou número (ex.: /placa ABC1234).</small></label>
        <label className="field">Palavras-chave no começo da mensagem<input value={commands.keywords} onChange={(event) => setCommands({ ...commands, keywords: event.target.value })} placeholder="cpf, placa, nome, telefone" /><small className="hint">Ex.: "cpf 123.456.789-00" conta como uso. Só vale a partir do momento em que o recurso foi ligado: o sistema não enxerga o histórico antigo do grupo.</small></label>
        <label className="field">Máximo de ofertas a não clientes por dia (24h)<input type="number" min="1" max="200" value={offerLimit} onChange={(event) => setOfferLimit(event.target.value)} /><small className="hint">Cada pessoa recebe a oferta uma vez a cada 30 dias. O que passar do limite espera para o dia seguinte. Use o delay abaixo para espaçar cada envio.</small></label>
        <label className="field">Mensagem privada com o link, para quem pagou mas ainda não está no grupo<textarea rows={4} value={messages.invite} onChange={(event) => setMessages({ ...messages, invite: event.target.value })} /><small className="hint">Use {'{nome}'}, {'{grupo}'} e {'{link}'}.</small></label>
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
