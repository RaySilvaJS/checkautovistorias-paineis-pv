import { useState } from 'react'
import { Check, SkipForward } from 'lucide-react'
import { toDigits } from './Messaging.jsx'

const lifetimePlans = ['Parceiro', 'Premium Vitalício']
const premiumPlan = { name: 'Premium Vitalício', type: '💎', value: 0, panel: 'Painel' }
const partnerPlan = { name: 'Parceiro', type: '🅿️', value: 0, panel: 'Parceiro' }
const formatPhone = (value) => {
  const digits = toDigits(value)
  return /^55\d{10,11}$/.test(digits) ? `55 ${digits.slice(2, 4)} ${digits.slice(4, -4)}-${digits.slice(-4)}` : digits
}
const clientStatus = (due) => {
  const days = Math.floor((new Date(`${due}T12:00:00`) - Date.now()) / 86400000)
  return days < 0 ? 'danger' : days <= 10 ? 'warning' : 'active'
}

function ContactStep({ contact, clients, groups, plans, onSave, onSkip }) {
  const choices = [...plans, partnerPlan, premiumPlan].filter((plan, index, all) => all.findIndex((other) => other.name === plan.name) === index)
  const guessed = choices.find((plan) => plan.name === contact.planHint)
  const emptyPlan = { name: '', type: '👤', value: 0, panel: 'Consulta completa' }
  const [name, setName] = useState(contact.name)
  const [phone, setPhone] = useState(formatPhone(contact.phone))
  const [planName, setPlanName] = useState(guessed?.name || '')
  const [value, setValue] = useState(guessed?.value || '')
  const [due, setDue] = useState(contact.due || '')
  const [selectedGroups, setSelectedGroups] = useState([])
  const plan = choices.find((item) => item.name === planName) || emptyPlan
  const lifetime = lifetimePlans.includes(planName)
  const digits = toDigits(phone)
  const existing = digits.length >= 8
    ? clients.find((client) => !String(client.phone).endsWith('@g.us') && toDigits(client.phone).slice(-8) === digits.slice(-8))
    : null
  const canSave = name.trim() && digits.length >= 10 && !existing && planName && (lifetime || due)
  const save = (event) => {
    event.preventDefault()
    if (!canSave) return
    const clientDue = lifetime ? '2099-12-31' : due
    onSave({
      id: `contact-${Date.now()}-${digits}`,
      name: name.trim(),
      phone: formatPhone(phone),
      group: selectedGroups.length ? selectedGroups.join(', ') : 'Privado',
      type: plan.type || '👤',
      plan: planName,
      value: Number(value) || 0,
      due: clientDue,
      status: clientStatus(clientDue),
      panel: plan.panel || 'Consulta completa',
    })
  }
  return <form className="form-grid contact-review" onSubmit={save}>
    <p className="hint full">Confira este contato. A data e o plano podem ter sido sugeridos pelo nome salvo no WhatsApp; nada será cadastrado até você confirmar.</p>
    <label>Nome do cliente<input required value={name} onChange={(event) => setName(event.target.value)} /></label>
    <label>WhatsApp<input required value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
    {existing && <p className="presence existing full">Este número já está cadastrado como <b>{existing.name}</b> · {existing.plan}. Pule para evitar duplicar.</p>}
    <label>Plano<select value={planName} onChange={(event) => {
      const chosen = choices.find((item) => item.name === event.target.value)
      setPlanName(event.target.value)
      setValue(chosen?.value || 0)
      if (lifetimePlans.includes(event.target.value)) setDue('')
    }}><option value="">Escolha o plano</option>{choices.map((item) => <option key={item.name} value={item.name}>{item.type} {item.name}{item.value > 0 ? ` · R$ ${item.value}` : ''}</option>)}</select></label>
    {!lifetime && <label>Valor personalizado (R$/mês)<input type="number" min="0" step="0.01" value={value} onChange={(event) => setValue(event.target.value)} /></label>}
    {lifetime
      ? <p className="hint full">Este plano não precisa de data de vencimento.</p>
      : <label>Data de vencimento<input type="date" required value={due} onChange={(event) => setDue(event.target.value)} /></label>}
    <fieldset className="contact-groups full"><legend>Grupos (opcional)</legend>
      {groups.length ? groups.map((group) => <label key={group.id}><input type="checkbox" checked={selectedGroups.includes(group.name)} onChange={(event) => setSelectedGroups((current) => event.target.checked ? [...current, group.name] : current.filter((name) => name !== group.name))} /> {group.name}</label>) : <small className="hint">Sem grupos cadastrados; o cliente ficará como Privado.</small>}
    </fieldset>
    <div className="modal-actions full">
      <button type="button" className="button ghost" onClick={onSkip}><SkipForward size={16} /> Pular contato</button>
      <button className="button primary" type="submit" disabled={!canSave}><Check size={16} /> Confirmar e cadastrar</button>
    </div>
  </form>
}

export function ContactImport({ contacts, source, clients, groups, plans, saveContact, close, done }) {
  const [index, setIndex] = useState(0)
  const [added, setAdded] = useState(0)
  const [skipped, setSkipped] = useState(0)
  const advance = (wasAdded) => {
    const nextAdded = added + Number(wasAdded)
    const nextSkipped = skipped + Number(!wasAdded)
    if (index + 1 >= contacts.length) { done(nextAdded, nextSkipped); return }
    setAdded(nextAdded)
    setSkipped(nextSkipped)
    setIndex((current) => current + 1)
  }
  const contact = contacts[index]
  return <div>
    <p className="hint">Só aparecem contatos cujo nome salvo contém uma data válida e um emoji. O WhatsApp pode mostrar apenas os contatos que esta sessão reconheceu; para importar a agenda inteira, use um arquivo .vcf ou .csv exportado do celular.</p>
    <p className="hint contact-progress">{source} · Contato {index + 1} de {contacts.length} · {added} confirmado{added === 1 ? '' : 's'} · {skipped} pulado{skipped === 1 ? '' : 's'}</p>
    <ContactStep key={`${index}:${contact.phone}`} contact={contact} clients={clients} groups={groups} plans={plans} onSave={(client) => { saveContact(client); advance(true) }} onSkip={() => advance(false)} />
    <p className="hint contact-bottom-note">Se não confirmar, o contato não será adicionado. Contatos repetidos são destacados para você pular.</p>
    <div className="modal-actions"><button type="button" className="button ghost" onClick={close}>Fechar revisão</button></div>
  </div>
}
