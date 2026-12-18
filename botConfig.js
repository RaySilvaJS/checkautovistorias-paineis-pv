import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const file = 'data/bot.json'

export const defaultConfig = {
  enabled: true,
  renewal: {
    enabled: true,
    keywords: 'renov, pix, pagar, pagando, mensalidade, assinatura, vencimento, venceu, vencido, vencendo, cobranca, quanto, valor, liberar, reativ, ativar',
    ignore: 'paguei, comprovante, ja fiz, fiz o pagamento, ja foi pago, pagamento feito, acabei de pagar, transferi',
    // Quem está em dia (mais que isso para vencer) só entra na conversa se escrever "renovar" de verdade —
    // as outras palavras (pix, valor, quanto...) são ignoradas para não ficar respondendo à toa.
    soonDays: 3,
    menu: 'Olá, {nome}! 👋 Vamos renovar seu acesso.\n\nQual plano você quer?\n\n{planos}\n\nResponda com o *número* do plano que eu gero o link de pagamento Pix na hora.\n{igual}',
    months: 'Perfeito! Quantos meses de *{plano}* você quer?\n\nResponda só com o número (1, 3, 6, 12…).',
    monthsRetry: 'Não entendi 😅 Quantos meses de *{plano}* você quer? Responda só com o número (1 a 24), ou escreva *cancelar*.',
    pix: 'Perfeito, {nome}! Segue o link de pagamento do plano *{plano}{mesesTexto}* — *{valor}*.\n\nÉ só abrir o link, copiar o código Pix (ou ler o QR Code) e pagar no app do seu banco.\n\nAssim que o pagamento cair eu confirmo por aqui. ✅',
    retry: 'Não entendi 😅 Responda com o *número* do plano:\n\n{planos}\n\nOu escreva *cancelar*.',
    cancelled: 'Tudo bem! Quando quiser renovar é só mandar *renovar*. 😉',
    // Manda o código Pix com o botão "Copiar código Pix" do WhatsApp (testado e aprovado no número do dono)
    pixButton: true,
  },
  rules: [
    { id: 'exemplo-horario', name: 'Exemplo: horário de atendimento', enabled: false, keywords: 'horario, atendimento, funciona', reply: 'Olá, {nome}! Atendemos todos os dias, das 8h às 22h. Assim que possível respondo por aqui. 🙂' },
  ],
}

const text = (value, fallback, max = 3000) => (typeof value === 'string' ? value.slice(0, max) : fallback)

// Textos padrão antigos: quem nunca os editou passa a usar o novo padrão (o Pix agora vai como link da página de pagamento)
const oldDefaults = {
  menu: 'Olá, {nome}! 👋 Vamos renovar seu acesso.\n\nQual plano você quer?\n\n{planos}\n\nResponda com o *número* do plano que eu gero o Pix copia e cola na hora.\n{igual}',
  pix: 'Perfeito, {nome}! Segue o Pix do plano *{plano}{mesesTexto}* — *{valor}*.\n\n⚠️ Para copiar certinho: *mantenha o dedo pressionado* sobre o código abaixo e toque em *Copiar*. Não toque nele como se fosse um link, senão o código vem errado.\n\nAssim que o pagamento cair eu confirmo por aqui. ✅',
}
const upgradeTexts = (renewal = {}) => Object.fromEntries(Object.entries(renewal).filter(([key, value]) => value !== oldDefaults[key]))

const merge = (saved = {}) => ({
  enabled: saved.enabled ?? defaultConfig.enabled,
  renewal: { ...defaultConfig.renewal, ...upgradeTexts(saved.renewal) },
  rules: Array.isArray(saved.rules) ? saved.rules : defaultConfig.rules,
})

let config = merge(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {})

export const getBotConfig = () => config

export function setBotConfig(input) {
  const renewal = input?.renewal || {}
  const next = {
    enabled: Boolean(input?.enabled),
    renewal: {
      enabled: Boolean(renewal.enabled),
      keywords: text(renewal.keywords, defaultConfig.renewal.keywords, 1000),
      ignore: text(renewal.ignore, defaultConfig.renewal.ignore, 1000),
      soonDays: Math.min(60, Math.max(0, Number(renewal.soonDays) >= 0 ? Number(renewal.soonDays) : defaultConfig.renewal.soonDays)),
      menu: text(renewal.menu, defaultConfig.renewal.menu),
      months: text(renewal.months, defaultConfig.renewal.months),
      monthsRetry: text(renewal.monthsRetry, defaultConfig.renewal.monthsRetry),
      pix: text(renewal.pix, defaultConfig.renewal.pix),
      retry: text(renewal.retry, defaultConfig.renewal.retry),
      cancelled: text(renewal.cancelled, defaultConfig.renewal.cancelled),
      pixButton: Boolean(renewal.pixButton),
    },
    rules: (Array.isArray(input?.rules) ? input.rules : []).slice(0, 50).map((rule, index) => ({
      id: text(rule.id, `regra-${Date.now()}-${index}`, 60),
      name: text(rule.name, 'Resposta', 100),
      enabled: Boolean(rule.enabled),
      keywords: text(rule.keywords, '', 1000),
      reply: text(rule.reply, ''),
    })),
  }
  config = next
  mkdirSync('data', { recursive: true })
  writeFileSync(file, JSON.stringify(config, null, 2))
  return config
}
