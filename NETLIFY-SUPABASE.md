# Publicar a LEAL MAX na Netlify + Supabase (plano gratuito)

Você vai usar 3 serviços: **Supabase** (banco de dados, login do painel e fotos), **GitHub** (guarda o código) e **Netlify** (coloca o site no ar).
Crie um projeto Supabase **novo e exclusivo** para a LEAL MAX, separado do projeto da LEAL ESSENCE.

---
## Parte 1 — Supabase

**1. Criar o projeto**
supabase.com → *New project* → nome `leal-max` → crie uma **senha do banco** (use só letras e números, e **guarde**) → região **South America (São Paulo)** → *Create*. Aguarde ficar pronto.

**2. Criar as tabelas**
Menu **SQL Editor** → *New query* → abra o arquivo `supabase/schema.sql` deste projeto, copie **tudo**, cole e clique em **Run**. Deve aparecer "Success". (Pode rodar de novo sem problema.)

**3. Criar o espaço das fotos**
Menu **Storage** → *New bucket* → nome exatamente `produtos` → ligue **Public bucket** → *Create*.

**4. Criar o usuário administrador**
Menu **Authentication → Users** → *Add user* → *Create new user* → e-mail e senha → marque **Auto Confirm User** → criar.
Depois, em **Authentication** (aba *Sign In / Providers*), **desligue "Allow new users to sign up"** para ninguém mais criar conta.
> Para trocar ou recuperar a senha no futuro: Authentication → Users → seu e-mail → redefinir senha.

**5. Copiar 4 informações** (guarde num bloco de notas):
| Variável | Onde achar |
|---|---|
| `SUPABASE_URL` | Project Settings → API (endereço `https://xxxx.supabase.co`) |
| `SUPABASE_PUBLISHABLE_KEY` | Project Settings → API Keys → chave **publishable** (`sb_publishable_…`) |
| `SUPABASE_SECRET_KEY` | mesma tela → chave **secret** (`sb_secret_…`). **É segredo: nunca poste nem suba ao GitHub.** |
| `DATABASE_URL` | botão **Connect** (topo) → **Transaction pooler** → copie o endereço e troque `[YOUR-PASSWORD]` pela senha do banco |

(Se o seu projeto ainda mostrar as chaves antigas `anon` e `service_role`, também funcionam nos mesmos campos.)

---
## Parte 2 — GitHub
Crie um repositório (pode ser privado) e envie o **conteúdo** da pasta `leal-max` (Add file → Upload files). **Não envie arquivo `.env`.**

---
## Parte 3 — Netlify
1. app.netlify.com → *Add new site* → *Import an existing project* → GitHub → escolha o repositório. Não precisa mudar nada nas configurações de build (o `netlify.toml` já cuida).
2. Antes de publicar, abra **Environment variables** e cadastre:

| Nome | Valor |
|---|---|
| `DATABASE_URL` | o endereço do *Transaction pooler* (com a senha) |
| `SUPABASE_URL` | `https://xxxx.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` |
| `SUPABASE_SECRET_KEY` | `sb_secret_…` |
| `ADMIN_EMAILS` | o e-mail do administrador criado no passo 4 |
| `SESSION_SECRET` | um texto aleatório com 40+ letras e números |
| `SITE_URL` | `https://nome-do-seu-site.netlify.app` (se ainda não souber, publique, veja o endereço, preencha e publique de novo) |

3. Clique em **Deploy**. Quando terminar, abra o endereço do site.

---
## Parte 4 — Conferir
1. Abra `seusite.netlify.app/admin` e entre com o e-mail e senha do Supabase.
2. Cadastre um produto com foto. Abra a loja e veja se aparece.
3. Faça um pedido de teste com o cupom **NATAL10** e confira a mensagem no WhatsApp. Cancele o pedido no painel (volta estoque e libera o cupom).
4. Em *Configurações*, confirme WhatsApp, Instagram e o link da LEAL ESSENCE.

## Se algo der errado
* **Página "Erro de configuração do servidor"**: falta alguma variável. Netlify → *Logs → Functions* mostra qual.
* **Login não entra**: confira se o e-mail está em `ADMIN_EMAILS` e se o usuário foi criado com *Auto Confirm*.
* **Foto não sobe**: confira o bucket `produtos` (público) e a `SUPABASE_SECRET_KEY`.
* **Erro de banco**: confira `DATABASE_URL` (use o *pooler*, porta 6543, senha correta; senha com símbolos como `@` ou `#` precisa ser codificada, por isso prefira letras e números).
* **Site fora do ar depois de muito tempo parado**: projetos gratuitos do Supabase podem ser pausados por inatividade. Reative em supabase.com.

## Limites a conhecer
* Planos gratuitos têm cotas (execuções das funções, banco de 500 MB–1 GB, armazenamento de fotos). Confira os valores atuais em netlify.com/pricing e supabase.com/pricing. Para uma loja pequena costumam bastar.
* A Netlify aceita ~6 MB por envio; o painel reduz as fotos no próprio navegador antes de enviar.
* Backup: o Supabase mantém backups conforme o plano; para ter cópia própria, use *Database → Backups* ou exporte as tabelas periodicamente.
