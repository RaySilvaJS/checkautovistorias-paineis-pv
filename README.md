# Checkauto Painéis

Painel de clientes, vencimentos, grupos monitorados e cobranças Pix.

## Importar clientes dos contatos

Na tela **Clientes**, use **Buscar contatos do WhatsApp** para revisar os nomes e números já reconhecidos pela sessão conectada, ou importe uma agenda exportada em `.vcf`/`.csv`. A lista reconhecida pela sessão pode ser parcial; para recuperar toda a agenda, exporte os contatos pelo celular e carregue o arquivo.

Só entram na revisão contatos cujo nome salvo contém uma data válida e um emoji. Eles são apresentados um de cada vez. Confira e ajuste nome, telefone, plano e vencimento; cada cadastro só é salvo ao clicar em **Confirmar e cadastrar**. Datas e planos identificados no nome do contato são apenas sugestões, e números já cadastrados são destacados.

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

## Atualizar a VPS pelo painel

O botão **Atualizar site** abre o workflow de deploy no GitHub Actions. Entre na conta GitHub que tem permissão para executar Actions e escolha **Run workflow** na branch `main`. O workflow conecta à VPS por SSH e executa `git pull --ff-only origin main`, `npm install`, `npm run build` e reinicia o servidor com `npm start`.

Configure estes repository secrets em **Settings > Secrets and variables > Actions** antes de usar:

- `VPS_HOST`: endereço da VPS.
- `VPS_SSH_PORT`: porta SSH (opcional; usa `22` quando omitida).
- `VPS_USER`: usuário SSH com permissão para atualizar `/opt/checkauto`, instalar dependências e executar `npm start`.
- `VPS_SSH_PRIVATE_KEY`: chave privada SSH desse usuário.
- `VPS_SSH_KNOWN_HOSTS`: entrada `known_hosts` da VPS, correspondente ao host e à porta SSH, para validar a identidade do servidor.

O workflow só publica a branch `main` e só pode ser iniciado por usuários com permissão de escrita no repositório; os comandos são fixos e nenhum comando arbitrário é aceito pelo site.
