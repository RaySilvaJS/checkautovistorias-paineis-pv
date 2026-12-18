// Página pública de pagamento Pix (o link que o cliente recebe no WhatsApp). Os dados vêm de /api/pay/:token.
export const payPageHtml = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Pagamento Pix</title>
<style>
  :root { --bg:#f4f6f8; --card:#fff; --text:#16202a; --muted:#64707d; --line:#e3e8ed; --brand:#12a150; --brand-dark:#0d7d3d; --warn:#b7791f; --warn-bg:#fdf3dc; --ok-bg:#dff5e8; --bad:#c0392b; --bad-bg:#fbe3e0; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0e1419; --card:#172028; --text:#e8eef3; --muted:#93a1ad; --line:#26323c; --brand:#2ecc71; --brand-dark:#27ae60; --warn:#f0c36d; --warn-bg:#3a2f14; --ok-bg:#143626; --bad:#ff7b6b; --bad-bg:#3d1c18; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; }
  main { max-width:460px; margin:0 auto; padding:20px 16px 40px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:16px; padding:20px; margin-bottom:14px; }
  .head { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-bottom:14px; }
  .secure { font-weight:600; font-size:14px; color:var(--brand); }
  .pill { font-size:12px; font-weight:700; padding:4px 10px; border-radius:999px; background:var(--warn-bg); color:var(--warn); }
  .pill.paid { background:var(--ok-bg); color:var(--brand-dark); }
  .pill.expired { background:var(--bad-bg); color:var(--bad); }
  .who { color:var(--muted); font-size:14px; margin:0; }
  .amount { font-size:36px; font-weight:800; margin:4px 0 2px; letter-spacing:-.5px; }
  .meta { color:var(--muted); font-size:13px; margin:0; }
  .trust { display:grid; grid-template-columns:repeat(3,1fr); gap:8px; text-align:center; font-size:12px; color:var(--muted); }
  .trust b { display:block; color:var(--text); font-size:13px; }
  h2 { font-size:15px; margin:0 0 4px; }
  .hint { color:var(--muted); font-size:13px; margin:0 0 10px; }
  .code { width:100%; min-height:92px; resize:none; border:1px solid var(--line); border-radius:10px; padding:10px; font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace; background:var(--bg); color:var(--text); word-break:break-all; }
  button { width:100%; border:0; border-radius:12px; padding:14px; font:700 16px system-ui,sans-serif; cursor:pointer; background:var(--brand); color:#fff; margin-top:10px; }
  button:active { background:var(--brand-dark); }
  button.ghost { background:transparent; color:var(--text); border:1px solid var(--line); font-weight:600; font-size:14px; padding:11px; }
  .qr { display:block; margin:12px auto 0; width:220px; height:220px; image-rendering:pixelated; background:#fff; padding:8px; border-radius:12px; }
  ol { margin:0; padding-left:20px; color:var(--muted); font-size:14px; } ol li { margin:4px 0; }
  .state { text-align:center; padding:26px 10px; }
  .state .icon { font-size:46px; } .state h1 { margin:8px 0 4px; font-size:22px; }
  footer { text-align:center; color:var(--muted); font-size:12px; margin-top:6px; }
  [hidden] { display:none !important; }
</style>
</head>
<body>
<main>
  <div class="card" id="summary" hidden>
    <div class="head"><span class="secure">🔒 Pagamento seguro</span><span class="pill" id="pill">Pendente</span></div>
    <p class="who" id="who"></p>
    <p class="amount" id="amount"></p>
    <p class="meta">Forma de pagamento: Pix · Ref. <span id="ref"></span></p>
  </div>

  <div class="card trust" id="trust" hidden>
    <div><b>Dados protegidos</b>sem cartão nem senha</div>
    <div><b>Confirmação</b>em segundos</div>
    <div><b>Pix oficial</b>Banco Central</div>
  </div>

  <div id="pay" hidden>
    <div class="card">
      <h2>Pix copia e cola</h2>
      <p class="hint">Recomendado no celular: copie o código e cole no app do seu banco.</p>
      <textarea class="code" id="code" readonly></textarea>
      <button id="copy">Copiar código Pix</button>
    </div>
    <div class="card">
      <h2>QR Code</h2>
      <p class="hint">Ou escaneie com a câmera do app do banco.</p>
      <img class="qr" id="qr" alt="QR Code Pix">
      <button class="ghost" id="download">Baixar QR</button>
    </div>
    <div class="card">
      <h2>Como pagar</h2>
      <ol><li>Abra o app do seu banco e escolha <b>Pix</b>.</li><li>Use <b>Pix copia e cola</b> ou <b>Ler QR Code</b>.</li><li>Confira o valor e confirme. A confirmação aparece aqui sozinha.</li></ol>
    </div>
  </div>

  <div class="card state" id="done" hidden><div class="icon">✅</div><h1>Pagamento confirmado!</h1><p class="hint">Obrigado! Seu acesso será renovado em instantes. Pode fechar esta página.</p></div>
  <div class="card state" id="expired" hidden><div class="icon">⏰</div><h1>Este link expirou</h1><p class="hint">Volte ao WhatsApp e peça um novo link de pagamento.</p></div>
  <div class="card state" id="missing" hidden><div class="icon">🔎</div><h1>Link não encontrado</h1><p class="hint">Confira se o link está completo ou peça um novo no WhatsApp.</p></div>

  <footer id="foot" hidden>Status atualizado automaticamente.</footer>
</main>
<script>
(function () {
  var token = location.pathname.split('/').filter(Boolean).pop()
  var $ = function (id) { return document.getElementById(id) }
  var timer, data
  var show = function (ids, on) { ids.forEach(function (id) { $(id).hidden = !on }) }

  function render(d) {
    data = d
    $('who').textContent = d.name ? 'Pagador: ' + d.name : ''
    $('amount').textContent = 'R$ ' + Number(d.amount).toFixed(2).replace('.', ',')
    $('ref').textContent = '#' + d.ref
    var pill = $('pill')
    pill.className = 'pill' + (d.status === 'paid' ? ' paid' : d.status === 'expired' ? ' expired' : '')
    pill.textContent = d.status === 'paid' ? 'Pago' : d.status === 'expired' ? 'Expirado' : 'Pendente'
    show(['summary', 'trust', 'foot'], true)
    show(['pay'], d.status === 'pending')
    show(['done'], d.status === 'paid')
    show(['expired'], d.status === 'expired')
    if (d.status === 'pending') { $('code').value = d.code; $('qr').src = d.qr || '' }
    if (d.status !== 'pending') { clearInterval(timer); $('foot').textContent = '' }
  }

  function load() {
    fetch('/api/pay/' + encodeURIComponent(token), { cache: 'no-store' }).then(function (r) {
      if (r.status === 404) { clearInterval(timer); show(['missing'], true); show(['summary', 'trust', 'pay', 'foot'], false); return null }
      return r.json()
    }).then(function (d) { if (d) render(d) }).catch(function () {})
  }

  $('copy').addEventListener('click', function () {
    var btn = $('copy'), done = function () { btn.textContent = 'Código copiado ✓'; setTimeout(function () { btn.textContent = 'Copiar código Pix' }, 2500) }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(data.code).then(done, function () { $('code').select(); document.execCommand('copy'); done() })
    else { $('code').select(); document.execCommand('copy'); done() }
  })
  $('download').addEventListener('click', function () {
    var a = document.createElement('a'); a.href = data.qr; a.download = 'pix-qrcode-' + data.ref + '.png'; document.body.appendChild(a); a.click(); a.remove()
  })

  load(); timer = setInterval(load, 5000)
})()
</script>
</body>
</html>`
