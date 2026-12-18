export const norm = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()

// "renov, pix, pagar" -> ['renov', 'pix', 'pagar'] (sem acento e minúsculo)
export const splitWords = (list) => String(list || '').split(/[,\n;]/).map(norm).filter(Boolean)

export const matchesAny = (text, list) => {
  const value = norm(text)
  return splitWords(list).some((word) => value.includes(word))
}

// Abre a conversa de renovação: bate com as palavras-chave e não é aviso de que já pagou
export const wantsRenewal = (text, config) => matchesAny(text, config.keywords) && !matchesAny(text, config.ignore)

export const isCancel = (text) => /^(cancelar|cancela|cancele|nao|deixa|deixa pra la|esquece|nenhum)\b/.test(norm(text))

// {nome}, {plano}... trocados; variável desconhecida fica como está
export const render = (template, vars) => String(template).replace(/\{(\w+)\}/g, (match, key) => (key in vars ? vars[key] : match))

const money = (value) => `R$ ${value.toFixed(2).replace('.', ',')}`
const digitEmoji = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣']

export const planList = (plans, current) => plans.map((plan, index) => `${digitEmoji[index] || `${index + 1}.`} *${plan.name}* — ${money(plan.value)}${plan.name === current ? '  _(seu plano atual)_' : ''}`).join('\n')

export const sameHint = (current) => (current ? 'Se for o mesmo plano de hoje, pode responder *igual*.' : '')

// Entende a resposta: número do menu, nome do plano, valor ("30") ou "igual" (mesmo plano atual)
export function pickPlan(text, plans, current) {
  const value = norm(text)
  if (current && /^(igual|o mesmo|mesmo|mesmo plano|o mesmo plano|esse mesmo|sim|isso|pode ser)\b/.test(value)) return plans.find((plan) => plan.name === current) || null
  const index = value.match(/^(?:opcao|plano|numero|n|o|a)?\s*(\d)\s*[.)!]*$/)
  if (index && plans[Number(index[1]) - 1]) return plans[Number(index[1]) - 1]
  const amount = value.match(/^(?:r\$\s*)?(\d+(?:[.,]\d{1,2})?)\s*(?:reais|r\$)?$/)
  if (amount) { const found = plans.find((plan) => Math.abs(plan.value - Number(amount[1].replace(',', '.'))) < 0.001); if (found) return found }
  const words = plans.map((plan) => ({ plan, key: norm(plan.name) }))
  if (/placa/.test(value)) return words.find((item) => item.key.includes('placa'))?.plan || null
  if (/painel/.test(value)) return words.find((item) => item.key === 'painel')?.plan || null
  if (/sawney|comum|simples|so o grupo|sozinho/.test(value)) return words.find((item) => item.key === 'sawney')?.plan || words.find((item) => !item.key.includes('placa'))?.plan || null
  return null
}

const monthWords = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12 }

// Entende "3", "3 meses", "um ano" (12), "tres"... Só aceita de 1 a 24 meses.
export function parseMonths(text) {
  const value = norm(text)
  if (/\bano\b|\banos\b/.test(value)) { const years = value.match(/(\d+)\s*anos?/); return Math.min(24, (years ? Number(years[1]) : 1) * 12) }
  const digits = value.match(/\d+/)
  if (digits) { const n = Number(digits[0]); return n >= 1 && n <= 24 ? n : null }
  const word = value.match(/\b([a-z]+)\b/)
  if (word && monthWords[word[1]]) return monthWords[word[1]]
  return null
}
