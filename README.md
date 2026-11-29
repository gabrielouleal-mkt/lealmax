# LEAL MAX — e-commerce multicategorias

Node.js + Express (Netlify + Supabase ou SQLite), com páginas renderizadas no servidor (bom para SEO), painel administrativo em `/admin`
e finalização de pedidos pelo WhatsApp. Aplicação independente da LEAL ESSENCE (sem dados ou credenciais em comum).

## Rodar localmente
```bash
npm install
cp .env.example .env        # defina SESSION_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD (mín. 10 caracteres)
# para desenvolvimento, NODE_ENV=development e DATABASE_URL=file:./data/leal-max.db
npm start                   # http://localhost:3000   |   painel: /admin
npm test                    # teste de ponta a ponta (banco temporário)
```
Na primeira execução o sistema aplica as migrações e cria: as 6 categorias do briefing, as configurações padrão
(WhatsApp +55 45 98404-1115 e site da LEAL ESSENCE), o cupom **NATAL10** e o administrador (a partir do `.env`).
**Nenhum produto, avaliação ou pedido de exemplo é criado** — cadastre seu catálogo em `/admin/produtos`.

## Estrutura (separação de responsabilidades)
```
backend/src/        servidor: rotas (public, api, admin), serviços (cart, orders, coupons, images, auth),
                    repositórios (catalog, settings), middleware (sessão, CSRF, autenticação)
database/           adaptadores SQLite e PostgreSQL, migrações SQL, seed
supabase/schema.sql tabelas + dados iniciais para colar no SQL Editor do Supabase
netlify/            função que executa o site na Netlify
frontend/           views EJS (public, admin, partials) e assets estáticos (css, js)
tests/              teste de ponta a ponta
```
Toda a aplicação conversa com o banco **só** pela interface `db.all/get/run/insert/tx` (`database/index.js`).

## Publicar (hospedagem online)
Duas formas, com o mesmo código:

1. **Netlify + Supabase (plano gratuito)** — veja **`NETLIFY-SUPABASE.md`** (passo a passo para leigos).
   O banco é PostgreSQL (`supabase/schema.sql`), o login do painel é o Supabase Auth (só e-mails em `ADMIN_EMAILS` entram)
   e as fotos ficam no Supabase Storage. O site roda como função da Netlify (`netlify/functions/server.js`, configurado em `netlify.toml`).
2. **Servidor próprio com SQLite** (Render com disco, VPS, Docker): `render.yaml` / `Dockerfile`; variáveis em `.env.example`
   (bloco "Alternativa"). O SQLite e as imagens ficam em disco persistente.

O modo é escolhido pelas variáveis: `DATABASE_URL=postgresql://…` + `SUPABASE_*` → Supabase; `DATABASE_URL=file:…` → SQLite local.
Em produção o app **não inicia** sem `SESSION_SECRET` forte (e sem `ADMIN_EMAILS` quando usa Supabase Auth).

## Como as regras principais funcionam
* **Preços e totais** são sempre calculados no servidor a partir do banco; o navegador só envia IDs e quantidades. O carrinho fica na sessão do servidor (tabela `sessions`), não em `localStorage`.
* **Pedido**: ao clicar em *Finalizar*, uma única transação valida estoque, aplica o cupom, grava cliente/pedido/itens, baixa o estoque e reserva o cupom. Só então o cliente é enviado ao WhatsApp (`wa.me`) com a mensagem pronta.
* **Cupom NATAL10** (10% sobre itens elegíveis, uso único por telefone): telefone normalizado (`55`+DDD+número); utilização `reservada` no pedido → `definitiva` quando o admin confirma/envia/conclui → `liberada` se cancelar (estoque também volta). A garantia final é um **índice único parcial** no banco (`ux_coupon_phone_active`) mais transação `BEGIN IMMEDIATE`; o teste dispara 8 pedidos simultâneos e só 1 passa.
* **Avaliações**: entram como pendentes; só aparecem após aprovação. Nada é gerado automaticamente.
* **LEAL ESSENCE**: seção na home, 100% clicável, abre em nova aba. URL e exibição ligam/desligam em *Configurações*.
* **Segurança**: senhas com bcrypt (custo 12), bloqueio após 5 erros, limite de tentativas, sessão HttpOnly/SameSite/secure, token CSRF em todo o painel, verificação de origem em toda requisição que altera dados, CSP restritiva (sem scripts/estilos inline), uploads convertidos por `sharp` (só JPG/PNG/WebP), `X-Robots-Tag: noindex` no painel.
* **LGPD**: aceite registrado por pedido (`consent_at`), dados mínimos, política editável em *Configurações* (texto-modelo: **revise com um profissional jurídico**), nada de clientes/pedidos é público. Pedidos antigos podem ser anonimizados/excluídos sob solicitação diretamente no banco (não há botão automático ainda).

## Testes
`npm test` (SQLite) e, com um PostgreSQL local, `TEST_PG=postgres://usuario:senha@127.0.0.1:5432/postgres npm test`
(PostgreSQL real + Supabase Auth/Storage simulados). Cobrem login, carrinho, cupom (incluindo 8 pedidos simultâneos),
cancelamento, avaliações, imagens e segurança.

## Limitações
1. Planos gratuitos têm cotas e o Supabase gratuito pode pausar projetos inativos.
2. Sem pagamento online, frete ou e-mails transacionais (decisão do briefing); o WhatsApp fecha a venda.
3. Busca simples (`LIKE`); para catálogos grandes, usar busca de texto do PostgreSQL.
4. Painel sem perfis de permissão (todos os e-mails de `ADMIN_EMAILS` têm acesso total).
