# Checkauto Painéis

Painel de clientes, vencimentos, grupos monitorados e cobranças Pix.

## LofyPay

A chave secreta fica somente no backend. Para configurar localmente:

1. Copie `.env.example` para `.env`.
2. Preencha `LOFYPAY_SECRET` com uma chave criada ou rotacionada no painel LofyPay.
3. Configure `LOFYPAY_WEBHOOK_URL` com uma URL HTTPS pública quando publicar o backend.
4. Rode `npm run server` em um terminal e `npm run dev` em outro.

A API local expõe:

- `POST /api/payments`: cria uma cobrança Pix pela rota `/api/v1/gateway`.
- `GET /api/payments/:id/status`: consulta o status na LofyPay.
- `POST /api/webhooks/lofypay`: recebe a confirmação e reconcilia pelo status oficial.
- `POST /api/bot/message`: recebe uma mensagem como `Pix 15` e devolve o copia-e-cola pronto para o bot enviar.

O bot de WhatsApp deve encaminhar para `/api/bot/message` o texto recebido e os dados do cliente. Configure `PIX_ALLOWED_AMOUNTS=15,30` para controlar os valores aceitos. A confirmação do pagamento continua sendo feita pelo webhook e pela consulta de status da LofyPay.

Em desenvolvimento, use uma chave `sk_test_`. Chaves `sk_live_` movimentam dinheiro real. Nunca coloque uma chave em `src/`, no navegador ou no Git.

Documentação: https://docs.lofypay.com/
