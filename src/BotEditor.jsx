import { useEffect, useRef, useState } from 'react'
import { Check, Plus, Send, X } from 'lucide-react'
import { call } from './Messaging.jsx'

// Botão "Copiar código Pix" do WhatsApp (experimental): liga/desliga e testa no seu próprio número antes de usar com clientes
function PixButtonSettings({ enabled, onChange }) {
  const [to, setTo] = useState('')
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState('')
  const test = async () => {
    setSending(true); setResult('')
    try { await call('/api/whatsapp/pix-button-test', { to }); setResult('Teste enviado. Olhe o WhatsApp desse número: o código deve vir com o botão “Copiar código Pix” embaixo.') }
    catch (failure) { setResult(failure.message) } finally { setSending(false) }
  }
  return <div className="rule-card">
    <div className="rule-head"><b style={{ flex: 1 }}>Botão “Copiar código Pix”</b><div className="switch"><button type="button" role="switch" aria-checked={enabled} aria-label="Usar o botão Copiar código Pix" className={`toggle ${enabled ? 'on' : ''}`} onClick={() => onChange(!enabled)}><i /></button><span>{enabled ? 'Ligado' : 'Desligado'}</span></div></div>
    <p className="hint">Sempre que um Pix é gerado, o código chega com um botão do próprio WhatsApp que copia tudo com um toque, sem o cliente precisar segurar e selecionar o texto. Vale para o Pix pedido pelo cliente no privado e para o que você envia em Cobranças e Pix. Se o envio do botão der erro, o sistema manda o código em texto normal. Se algum cliente disser que o botão não aparece, é só desligar aqui.</p>
    <div className="sim-form"><input className="sim-name" style={{ width: 200 }} value={to} onChange={(event) => setTo(event.target.value)} placeholder="Seu número: (11) 99999-9999" aria-label="Número que recebe o teste" /><button type="button" className="button ghost" disabled={sending || !to.trim()} onClick={test}>{sending ? 'Enviando…' : 'Enviar teste do botão'}</button></div>
    {result && <p className="hint">{result}</p>}
  </div>
}

const renewalFields = [
  { key: 'menu', label: 'Pergunta do plano (quando pedem "renovar")', hint: 'Use {nome}, {planos} (lista numerada com preços) e {igual} (aviso "responda igual", só para quem já é cliente).' },
  { key: 'months', label: 'Pergunta de quantos meses (depois de escolher o plano)', hint: 'Use {nome} e {plano}.' },
  { key: 'monthsRetry', label: 'Quando não entende a quantidade de meses', hint: 'Use {nome} e {plano}.' },
  { key: 'pix', label: 'Mensagem do Pix (o código copia e cola vai logo depois, em outra mensagem)', hint: 'Use {nome}, {plano}, {meses}, {mesesTexto} (" (3 meses)", vazio se for 1) e {valor} (já multiplicado pelos meses).' },
  { key: 'retry', label: 'Quando o cliente não escolhe um plano válido', hint: 'Use {nome} e {planos}.' },
  { key: 'cancelled', label: 'Quando o cliente escreve "cancelar"', hint: 'Use {nome}.' },
]

function Switch({ checked, onChange, children }) {
  return <div className="switch"><button type="button" role="switch" aria-checked={checked} className={`toggle ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}><i /></button><span>{children ?? (checked ? 'Ativado' : 'Desativado')}</span></div>
}

function Simulator() {
  const [session, setSession] = useState(() => Math.random().toString(36).slice(2))
  const [name, setName] = useState('João')
  const [text, setText] = useState('')
  const [chat, setChat] = useState([])
  const [error, setError] = useState('')
  const end = useRef(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [chat])
  const send = async (event) => {
    event.preventDefault()
    const message = text.trim()
    if (!message) return
    setText(''); setError('')
    setChat((list) => [...list, { from: 'client', text: message }])
    try {
      const data = await call('/api/bot/simulate', { session, name, text: message })
      setChat((list) => [...list, ...(data.replies.length ? data.replies.map((reply) => ({ from: 'bot', text: reply })) : [{ from: 'none', text: 'O robô não responderia essa mensagem.' }])])
    } catch (failure) { setError(failure.message) }
  }
  return <section className="panel-card bot-section">
    <div className="bot-section-head"><div><h2>Testar o robô</h2><p className="hint">Escreva como se fosse o cliente. Nada é enviado de verdade e nenhum Pix é gerado. Vale a última versão <b>salva</b>.</p></div><button className="button ghost" onClick={() => { setChat([]); setSession(Math.random().toString(36).slice(2)) }}>Nova conversa</button></div>
    <div className="sim-chat">{chat.length === 0 && <p className="hint">Experimente: renovar</p>}{chat.map((message, index) => <div key={index} className={`bubble ${message.from}`}>{message.text}</div>)}<div ref={end} /></div>
    {error && <p className="error">{error}</p>}
    <form className="sim-form" onSubmit={send}><input className="sim-name" value={name} onChange={(event) => setName(event.target.value)} title="Nome do cliente na simulação" /><input value={text} onChange={(event) => setText(event.target.value)} placeholder="Mensagem do cliente…" /><button className="button primary" type="submit"><Send size={15} /> Enviar</button></form>
  </section>
}

export function BotEditor({ setToast }) {
  const [config, setConfig] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { call('/api/bot/config').then(setConfig).catch(() => setError('Servidor offline. Rode npm start e recarregue a página.')) }, [])

  if (!config) return <div className="page"><p className="error">{error || 'Carregando…'}</p></div>

  const change = (patch) => { setConfig((current) => ({ ...current, ...patch })); setDirty(true) }
  const changeRenewal = (patch) => change({ renewal: { ...config.renewal, ...patch } })
  const changeRule = (id, patch) => change({ rules: config.rules.map((rule) => rule.id === id ? { ...rule, ...patch } : rule) })
  const save = async () => {
    setSaving(true); setError('')
    try { setConfig(await call('/api/bot/config', config)); setDirty(false); setToast('Respostas automáticas salvas') }
    catch (failure) { setError(failure.message) } finally { setSaving(false) }
  }

  return <div className="page">
    <div className="page-heading">
      <div><p className="eyebrow">Automação</p><h1>Respostas automáticas</h1><p className="subheading">Aqui você define o que o robô responde no privado do WhatsApp, por exemplo quando o cliente pede para renovar. Edite os textos, ligue ou desligue cada resposta e teste no fim da página.</p></div>
      <div className="heading-actions"><Switch checked={config.enabled} onChange={(enabled) => change({ enabled })}>{config.enabled ? 'Robô ligado' : 'Robô desligado'}</Switch><button className="button primary" disabled={!dirty || saving} onClick={save}><Check size={16} /> {saving ? 'Salvando…' : dirty ? 'Salvar alterações' : 'Salvo'}</button></div>
    </div>
    {error && <p className="error">{error}</p>}
    {!config.enabled && <p className="hint">Com o robô desligado, ele não responde nada no WhatsApp. Lembre de salvar.</p>}

    <section className="panel-card bot-section">
      <div className="bot-section-head"><div><h2>Renovação por Pix</h2><p className="hint">O cliente escreve "renovar", "manda o pix"… O robô pergunta o plano e gera o Pix copia e cola. "30 pix" gera direto.</p></div><Switch checked={config.renewal.enabled} onChange={(enabled) => changeRenewal({ enabled })} /></div>
      <label className="field">Palavras que iniciam a renovação (separe por vírgula)<textarea rows={2} value={config.renewal.keywords} onChange={(event) => changeRenewal({ keywords: event.target.value })} /><small className="hint">Basta a mensagem conter a palavra ou o começo dela (sem acento): "renov" pega renovar, renovação, renovo…</small></label>
      <label className="field">Não abrir o menu se a mensagem tiver (cliente avisando que já pagou)<textarea rows={2} value={config.renewal.ignore} onChange={(event) => changeRenewal({ ignore: event.target.value })} /></label>
      <label className="field">Cliente em dia: só conversa se pedir "renovar". Até quantos dias antes de vencer as outras palavras (pix, valor, quanto…) já valem?<input type="number" min="0" max="60" value={config.renewal.soonDays} onChange={(event) => changeRenewal({ soonDays: event.target.value })} /><small className="hint">Quem tem mais dias que isso para vencer não recebe resposta dessas palavras soltas — só de "renovar" mesmo. Quem não é cliente cadastrado continua funcionando normalmente (pode ser um novo comprando pela primeira vez).</small></label>
      {renewalFields.map((field) => <label className="field" key={field.key}>{field.label}<textarea rows={field.key === 'menu' ? 6 : 4} value={config.renewal[field.key]} onChange={(event) => changeRenewal({ [field.key]: event.target.value })} /><small className="hint">{field.hint}</small></label>)}
      <PixButtonSettings enabled={Boolean(config.renewal.pixButton)} onChange={(value) => changeRenewal({ pixButton: value })} />
      <small className="hint">Os planos e preços do menu vêm de Clientes → Planos e valores.</small>
    </section>

    <section className="panel-card bot-section">
      <div className="bot-section-head"><div><h2>Respostas personalizadas</h2><p className="hint">Quando a mensagem tiver uma das palavras, o robô manda a resposta. Elas têm prioridade sobre a renovação. Cada resposta só é enviada 1 vez por minuto para a mesma pessoa.</p></div><button className="button ghost" onClick={() => change({ rules: [...config.rules, { id: `regra-${Date.now()}`, name: 'Nova resposta', enabled: true, keywords: '', reply: 'Olá, {nome}! ' }] })}><Plus size={16} /> Adicionar resposta</button></div>
      {config.rules.length === 0 && <p className="hint">Nenhuma resposta personalizada. Clique em Adicionar resposta.</p>}
      {config.rules.map((rule) => <div className="rule-card" key={rule.id}>
        <div className="rule-head"><input value={rule.name} onChange={(event) => changeRule(rule.id, { name: event.target.value })} /><Switch checked={rule.enabled} onChange={(enabled) => changeRule(rule.id, { enabled })} /><button className="icon-button" title="Remover" onClick={() => window.confirm(`Remover "${rule.name}"?`) && change({ rules: config.rules.filter((item) => item.id !== rule.id) })}><X size={16} /></button></div>
        <label className="field">Palavras-chave (separe por vírgula)<input value={rule.keywords} onChange={(event) => changeRule(rule.id, { keywords: event.target.value })} placeholder="horario, atendimento, funciona" /></label>
        <label className="field">Resposta<textarea rows={4} value={rule.reply} onChange={(event) => changeRule(rule.id, { reply: event.target.value })} /><small className="hint">Use {'{nome}'} para o nome do cliente e *texto* para negrito.</small></label>
      </div>)}
    </section>

    {dirty && <p className="hint">Você tem alterações não salvas. O simulador abaixo usa a última versão salva.</p>}
    <Simulator />
  </div>
}
