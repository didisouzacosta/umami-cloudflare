<p align="center">
  <img src="https://content.umami.is/website/images/umami-logo.png" alt="Umami" width="80">
</p>

<h1 align="center">Umami na Cloudflare</h1>

<p align="center">
  O <a href="https://github.com/umami-software/umami">Umami</a> (analytics de código aberto, sem cookies) rodando inteiro na Cloudflare:
  Workers + Hyperdrive + Postgres, sem servidor para cuidar.
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/didisouzacosta/umami-cloudflare"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" /></a>
</p>

---

## Sumário

- [O que é](#o-que-é)
- [Arquitetura](#arquitetura)
- [Como funciona](#como-funciona)
- [Antes de começar](#antes-de-começar)
- [Instalar com o botão](#instalar-com-o-botão)
- [Instalar na mão](#instalar-na-mão)
- [Depois do deploy (obrigatório)](#depois-do-deploy-obrigatório)
- [Segurança](#segurança)
- [Integrar: site (web)](#integrar-site-web)
- [Integrar: app (iOS, Android e outros)](#integrar-app-ios-android-e-outros)
- [Prompts para a IA](#prompts-para-a-ia)
- [Operação: atualizar, backup e custo](#operação-atualizar-backup-e-custo)
- [Mais de uma instalação (pessoal e empresa)](#mais-de-uma-instalação-pessoal-e-empresa)
- [Limites conhecidos](#limites-conhecidos)

## O que é

Um fork do Umami v3 com o mínimo de mudanças para rodar num Worker da Cloudflare:

- o app Next.js é empacotado com o [OpenNext](https://opennext.js.org/cloudflare) (`opennextjs-cloudflare`);
- o Prisma usa o runtime `cloudflare` e fala com o Postgres pelo **Hyperdrive** (pool de conexões perto do banco);
- `cloudflare/worker.ts` envolve o Worker do OpenNext para pôr país, estado e cidade (do `request.cf`) nos
  cabeçalhos que o Umami lê e para limitar tentativas de login por IP;
- o pacote foi enxugado (ícones e clientes de Redis, Kafka e ClickHouse que não são usados).

O Umami em si (painel, relatórios, API, script de coleta) é o mesmo do original. Detalhes técnicos das
mudanças e medições: [CLOUDFLARE.md](CLOUDFLARE.md).

## Arquitetura

```mermaid
flowchart LR
    subgraph Clientes
        S[Site<br/>script.js]
        A[App iOS / Android<br/>POST /api/send]
        P[Você no painel]
    end

    subgraph Cloudflare
        ACC{{Cloudflare Access<br/>painel: só quem você liberar<br/>coleta: liberada}}
        W[Worker umami<br/>OpenNext + Next.js<br/>cloudflare/worker.ts]
        AS[(Assets estáticos<br/>JS, CSS, script.js)]
        RL[[Rate limit<br/>login e coleta]]
        H[Hyperdrive<br/>pool de conexões]
    end

    DB[(Postgres<br/>PlanetScale, Neon,<br/>Supabase...)]

    S --> ACC
    A --> ACC
    P --> ACC
    ACC --> W
    W --> AS
    W --> RL
    W --> H --> DB
```

| Peça | Papel | Onde está configurada |
|---|---|---|
| Worker `umami` | Roda o Umami (páginas, API e coleta) | `wrangler.jsonc`, `cloudflare/worker.ts`, `open-next.config.ts` |
| Assets | Arquivos estáticos servidos direto da borda, sem acordar o Worker | `assets` no `wrangler.jsonc` |
| Hyperdrive | Guarda a senha do banco e mantém o pool de conexões perto dele | `hyperdrive` no `wrangler.jsonc` |
| Postgres | Onde ficam sites, usuários e eventos | Fora da Cloudflare (qualquer Postgres 12+ acessível pela internet) |
| Rate limit | Login (senha e 2FA): 10 por minuto por IP. Coleta: 300 eventos por minuto por IP (aproximado) | `ratelimits` no `wrangler.jsonc`, `cloudflare/worker.ts` |
| Cloudflare Access | Tranca o painel e a API; deixa só os caminhos de coleta abertos | Painel da Cloudflare (Zero Trust), veja [Segurança](#segurança) |

## Como funciona

1. **Coleta.** O site carrega `/script.js` (estático, vem dos assets) e manda cada visita e evento para
   `/api/send` em segundo plano. Um app manda o mesmo JSON direto para `/api/send`.
2. **Worker.** O pedido entra no `cloudflare/worker.ts`, que copia a localização da Cloudflare
   (`cf-ipcountry`, `cf-region-code`, `cf-ipcity`) para os cabeçalhos e passa para o Umami. O IP
   vem do `cf-connecting-ip` (`CLIENT_IP_HEADER`), que o visitante não consegue forjar.
3. **Sem cookies.** O Umami cria um id de sessão a partir de um hash (site, IP, navegador, data) com
   sal que muda; o IP não é guardado.
4. **Banco.** As consultas saem do Worker para o Hyperdrive, que reaproveita conexões abertas com o
   Postgres. O `DATABASE_URL` do Worker não tem senha (`postgresql://hyperdrive.invalid/postgres`): o
   Prisma só lê o tipo do banco, e quem guarda a senha é o Hyperdrive.
5. **Painel.** Você abre o domínio, passa pelo Cloudflare Access e entra com o usuário do Umami.

Latência: o Worker roda perto do visitante e o banco fica numa região só. Com pouco tráfego, boa parte
dos pedidos acorda um Worker frio (1 a 1,5 s), mas ninguém espera por isso: o script manda em segundo
plano. Para o painel ficar mais rápido, ponha o Worker perto do banco com `placement` (veja
`wrangler.adriano.jsonc`).

## Antes de começar

- Conta na Cloudflare com o **Workers Paid** (US$ 5/mês). O pacote do Umami passa dos 3 MB do plano grátis.
- Um **Postgres** acessível pela internet, com a URL direta (`postgresql://usuario:senha@host:5432/banco`).
  Mais simples: criar um PlanetScale Postgres pelo próprio painel da Cloudflare (Workers → Hyperdrive),
  que já cria o Hyperdrive junto. Neon e Supabase também servem. Escolha a região mais perto de quem vai
  usar o painel.
- Um domínio na Cloudflare (para pôr o Access na frente). Dá para começar no `workers.dev`, mas não
  deixe assim (veja [Depois do deploy](#depois-do-deploy-obrigatório)).
- Para instalar na mão: Node 20.19+ (22 LTS), `pnpm` 12.3.4 (`npx pnpm@12.3.4`) e o Wrangler logado
  (`npx wrangler login`).

## Instalar com o botão

> **Experimental.** O botão funciona para a maioria dos projetos da Cloudflare, mas o Umami é grande
> (build de alguns minutos, Prisma, pnpm). Se algum passo falhar, siga [Instalar na mão](#instalar-na-mão)
> ou use o [prompt de instalação](#1-instalar-do-zero-até-a-cloudflare).

1. Clique em **Deploy to Cloudflare** no topo.
2. A Cloudflare cria uma cópia deste repositório no seu GitHub e mostra a tela de configuração:
   - **Nome do Worker:** deixe `umami`. Se mudar, troque também o `service` do `WORKER_SELF_REFERENCE`
     no `wrangler.jsonc` da sua cópia (é o Worker chamando ele mesmo).
   - **HYPERDRIVE:** cole a URL direta do Postgres.
   - **APP_SECRET:** gere com `openssl rand -hex 32` e guarde.
   - **DATABASE_URL:** deixe `postgresql://hyperdrive.invalid/postgres`.
3. A Cloudflare faz o build (`pnpm build`) e o deploy (`pnpm run deploy`; o `run` é obrigatório, porque `pnpm deploy` é um comando do próprio pnpm).
4. **Crie as tabelas** (o primeiro deploy ainda não tem a URL direta para isso). Escolha um:
   - **Automático daqui em diante (recomendado):** no painel da Cloudflare, Workers → `umami` →
     Settings → Build → Variables and secrets, crie `DIRECT_DATABASE_URL` com a URL direta do banco
     (marque como secreta) e rode o build de novo (Deployments → Retry). O `pnpm run deploy` roda as
     migrations antes de publicar, toda vez.
   - **Uma vez, do seu computador:** `DATABASE_URL="postgresql://usuario:senha@host:5432/banco" npx pnpm@12.3.4 db:migrate`
     dentro da sua cópia.
5. Siga [Depois do deploy](#depois-do-deploy-obrigatório) **na hora**.

Cada push na branch principal da sua cópia faz build e deploy de novo (Workers Builds).

## Instalar na mão

```bash
git clone https://github.com/didisouzacosta/umami-cloudflare.git
cd umami-cloudflare
npx pnpm@12.3.4 install

# 1. Hyperdrive apontando para o seu Postgres (pule se criou pelo painel, com o PlanetScale)
npx wrangler hyperdrive create umami --caching-disabled --connection-string="postgresql://usuario:senha@host:5432/banco"
#    Copie o id que sair e ponha no lugar de 000... em "hyperdrive" no wrangler.jsonc

# 2. Tabelas
DATABASE_URL="postgresql://usuario:senha@host:5432/banco" npx pnpm@12.3.4 db:migrate

# 3. Segredos do Worker
cp .dev.vars.example .dev.vars        # só para rodar local
npx wrangler secret put APP_SECRET    # cole o resultado de: openssl rand -hex 32
npx wrangler secret put DATABASE_URL  # cole: postgresql://hyperdrive.invalid/postgres

# 4. Build e deploy
npx pnpm@12.3.4 build
npx pnpm@12.3.4 run deploy   # o `run` é obrigatório: `pnpm deploy` é outro comando do pnpm
```

Cuidados:

- **Nenhum `.env` na pasta durante o build.** O OpenNext copia todo arquivo `.env*` para dentro do
  Worker publicado. Se você tem um `.env` para rodar local, tire da pasta antes do `build`.
- O `deploy` do OpenNext chama `pnpm exec wrangler`, então o `pnpm` precisa estar no `PATH`
  (`npm i -g pnpm@12.3.4` ou `corepack enable`).
- Com `DIRECT_DATABASE_URL` no ambiente, o `pnpm run deploy` roda as migrations antes de publicar
  (`cloudflare/migrate.mjs`).

Rodar no seu computador: [CLOUDFLARE.md, "Local run"](CLOUDFLARE.md#local-run).

## Depois do deploy (obrigatório)

O Umami nasce com o usuário **`admin` / senha `umami`**. Enquanto isso não muda, qualquer pessoa que
achar o endereço entra no painel.

1. **Troque a senha agora.** Entre com `admin` / `umami`, vá em Settings → Profile e troque. Ligue o 2FA.
2. **Ponha um domínio.** Workers → `umami` → Settings → Domains & Routes → Add → Custom domain
   (ex.: `analytics.suaempresa.com.br`).
3. **Ponha o Cloudflare Access na frente** (Zero Trust → Access → Applications), com duas aplicações
   self-hosted no mesmo domínio:
   - **Umami · painel:** o domínio inteiro, política *Allow* só para os e-mails de quem usa o painel.
   - **Umami · coleta:** os caminhos `/script.js`, `/api/send` e `/api/batch`, política *Bypass*
     para todos. O caminho mais específico vence, então sites e apps continuam mandando eventos.
     Só abra também `/recorder.js` e `/api/record` (gravação de sessão) ou `/p` e `/q` (pixel e
     link) se for usar esses recursos.
4. **Desligue o `workers.dev`** (senão o painel continua aberto por lá, sem Access): Settings →
   Domains & Routes → workers.dev → Disable. Na sua cópia, ponha `"workers_dev": false` e o domínio em
   `routes` no `wrangler.jsonc` (modelo em `wrangler.adriano.jsonc`), para o próximo deploy não ligar de novo.
5. **Desligue o cache do Hyperdrive:** `npx wrangler hyperdrive update <id> --caching-disabled`
   (ou no painel: Hyperdrive → `umami` → Settings → Caching → Disable). Com o cache ligado (padrão:
   60 s), o painel lê respostas guardadas: o site, funil ou relatório que você acabou de criar não aparece
   na lista por até um minuto, e parece que não foi criado. A coleta só grava, então não ganha nada com o cache.
6. **Crie os sites** em Settings → Websites → Add website. Cada site ou app tem um **Website ID**
   (UUID): é ele que vai no script e no `/api/send`.

## Segurança

O que já vem no código:

| Camada | O que faz |
|---|---|
| Rate limit do login | 10 tentativas por minuto por IP em `/api/auth/login` e `/api/2fa/verify` (devolve 429) |
| Rate limit da coleta | 300 eventos por minuto por IP em `/api/send` e `/api/batch` (devolve 429, antes de chegar ao banco) |
| `CLIENT_IP_HEADER=cf-connecting-ip` | O IP vem da Cloudflare; cabeçalhos como `True-Client-IP` mandados pelo visitante são ignorados |
| `DATABASE_URL` sem senha | A senha do banco fica só no Hyperdrive, nunca nos segredos do Worker nem no código |
| `DISABLE_TELEMETRY=1` | O Umami não manda telemetria para fora |
| `global_fetch_strictly_public` | O Worker não consegue chamar endereços internos |
| DDoS da Cloudflare | Sempre ligado, sem configuração |

> Os limites do Worker são **aproximados**: cada local da Cloudflare conta à parte, a contagem
> sincroniza em segundo plano e um limite recém-criado leva alguns minutos para começar a valer.
> Seguram abuso contínuo, não uma rajada curta. Para um teto firme, use a regra de rate limiting
> da zona (abaixo).

O que ligar na Cloudflare (tudo cabe no plano grátis; é o que roda em `analytics.adrianosouzacosta.com.br`):

1. **Cloudflare Access** como em [Depois do deploy](#depois-do-deploy-obrigatório), com o painel em
   sessão de 24 h, cookie preso ao aparelho (*binding cookie*) e SameSite `Lax`.
2. **Regra de rate limiting da zona** (Security → WAF → Rate limiting rules) para `/api/send` e
   `/api/batch` do seu host: 300 pedidos em 10 s por IP, ação *Block* por 10 s. É o teto firme, na
   borda, antes do Worker. O plano grátis tem **uma** regra: se ela já existe para outro serviço,
   junte as duas condições com `or` na mesma regra.
3. **Regra personalizada do WAF** (Security → WAF → Custom rules): no seu host, `/api/send` e
   `/api/batch` só aceitam `POST` e `OPTIONS` (o preflight do CORS); o resto é bloqueado.
   ```text
   (http.host eq "analytics.suaempresa.com.br" and http.request.uri.path in {"/api/send" "/api/batch"}
    and not http.request.method in {"POST" "OPTIONS"})
   ```
4. **Cabeçalhos de segurança** (Rules → Transform Rules → Response headers), só no seu host:
   `Strict-Transport-Security: max-age=31536000`, `X-Content-Type-Options: nosniff` e
   `Referrer-Policy: strict-origin-when-cross-origin`.
5. **TLS mínimo 1.2** (SSL/TLS → Edge Certificates) e **DNSSEC** (DNS → Settings; depois cadastre o
   registro DS no registrador do domínio, como o Registro.br).
6. **Alerta de ataque** (Notifications → HTTP DDoS Attack Alert) e o alerta de orçamento da conta.

O que **não** ligar:

- **Bot Fight Mode** e **"Under Attack" no domínio inteiro**: bloqueiam o `/api/send` dos apps e dos
  servidores (que não rodam o JavaScript do desafio), e o plano grátis não aceita exceção. O "Under
  Attack" fica só para emergência.

No próprio Umami e no banco:

- Troque a senha padrão, ligue o 2FA e dê o papel *view-only* a quem só lê relatórios.
- No script de cada site, preencha `data-domains` para não contar visitas de cópias do seu site.
- No banco, o usuário do Hyperdrive só precisa ler e gravar dados (as migrations rodam com outro
  usuário, pela URL direta), com senha forte e backup ligado.

## Integrar: site (web)

Cole no `<head>` de todas as páginas (troque o domínio e o Website ID):

```html
<script
  defer
  src="https://analytics.suaempresa.com.br/script.js"
  data-website-id="00000000-0000-0000-0000-000000000000"
  data-domains="suaempresa.com.br,www.suaempresa.com.br"
  data-exclude-search="true"
></script>
```

- Visitas de página contam sozinhas, inclusive em SPA (React, Astro com View Transitions, Next).
- Evento por atributo, sem código: `<button data-umami-event="assinar" data-umami-event-plano="pro">`.
- Evento por código: `umami.track('assinar', { plano: 'pro' })`.
- `data-exclude-search="true"` não guarda a query string (onde costuma vazar e-mail, token, busca).
- Com **CSP**, libere o domínio em `script-src` e `connect-src`.
- Não mande dado pessoal (nome, e-mail, telefone, ids de cliente) nos eventos.

## Integrar: app (iOS, Android e outros)

Não há SDK oficial para iOS ou Android: o app manda um `POST` para `/api/send`, o mesmo que o script faz.

```http
POST https://analytics.suaempresa.com.br/api/send
Content-Type: application/json
User-Agent: SeuApp/1.4.0 (iPhone; iOS 26.1)

{
  "type": "event",
  "payload": {
    "website": "00000000-0000-0000-0000-000000000000",
    "hostname": "app.suaempresa.com.br",
    "url": "/onboarding/passo-1",
    "title": "Onboarding",
    "language": "pt-BR",
    "screen": "393x852",
    "name": "assinar",
    "data": { "plano": "pro" },
    "id": "id-estavel-por-instalacao"
  }
}
```

- **Sem `name`** = visualização de tela; **com `name`** = evento.
- **`User-Agent` de verdade** (nome do app, versão, sistema). O Umami descarta pedidos de robôs, e um
  `User-Agent` vazio ou de biblioteca HTTP pode ser tratado como robô.
- **`id`**: um UUID gerado na primeira abertura e guardado no aparelho (não use IDFA/AAID nem dado
  pessoal). Mantém a mesma pessoa ao trocar de rede, o que a retenção precisa.
- Mande **em segundo plano**, sem travar a tela, e descarte se falhar (ou guarde numa fila curta).
- `hostname` é só um rótulo para o app aparecer separado do site no Umami.
- A localização sai do IP do aparelho pela Cloudflare. Evento mandado do seu servidor (com `ip` no
  payload) fica sem localização (veja [Limites conhecidos](#limites-conhecidos)).
- Do servidor (Node), dá para usar o [`@umami/node`](https://www.npmjs.com/package/@umami/node).

## Prompts para a IA

Prompts prontos para colar num assistente com acesso ao terminal e ao código (Claude Code, Cursor e
parecidos). Troque o que está entre `<>`.

### 1. Instalar do zero até a Cloudflare

```text
Quero instalar o Umami (analytics) na minha conta da Cloudflare usando o fork
https://github.com/didisouzacosta/umami-cloudflare. Leia o README.md e o CLOUDFLARE.md dele antes de
qualquer coisa e siga a seção "Instalar na mão", passo a passo, me mostrando cada comando antes de rodar.

Dados:
- Domínio do painel: <analytics.suaempresa.com.br> (a zona já está na minha conta da Cloudflare)
- Banco: <"crie um PlanetScale Postgres pela Cloudflare" ou "já tenho um Postgres: me peça a URL">
- Região do banco: <ex.: us-east-1>
- E-mails que podem entrar no painel: <voce@suaempresa.com.br>

Regras:
1. Confira antes: Node 20.19+, pnpm 12.3.4 e `npx wrangler whoami`. Se a conta não tiver Workers Paid,
   pare e me avise.
2. Nunca escreva senha ou URL do banco em arquivo versionado nem no chat; peça para eu colar no
   terminal quando precisar (wrangler secret put, variáveis só no comando).
3. Crie o Hyperdrive com o cache desligado (--caching-disabled), ponha o id numa cópia do wrangler.jsonc chamada wrangler.<nome>.jsonc, com o
   domínio em "routes" (custom_domain), "workers_dev": false e "placement" na região do banco
   (modelo: wrangler.adriano.jsonc). Adicione um script "deploy:cf:<nome>" no package.json como o
   "deploy:cf:adriano".
4. Rode as migrations com a URL direta, faça o build sem nenhum .env na pasta e publique com a
   configuração nova.
5. Crie no Cloudflare Access as duas aplicações (painel com Allow para os e-mails acima; coleta com
   Bypass nos caminhos do README) e uma regra de rate limiting no WAF para /api/send e /api/batch.
6. No fim, confira: /script.js responde 200 sem login, o domínio pede o login do Access, e o
   workers.dev está desligado. Me lembre de trocar a senha admin/umami e ligar o 2FA.
7. Me entregue um resumo com o que foi criado (Worker, Hyperdrive, apps do Access, regra do WAF)
   e onde está cada coisa.
```

### 2. Integrar num site (web)

```text
Quero medir este site com o meu Umami, que está em https://<analytics.suaempresa.com.br>.
O Website ID é <uuid> (Umami → Settings → Websites). Documentação da integração: README de
https://github.com/didisouzacosta/umami-cloudflare, seção "Integrar: site (web)".

Faça:
1. Descubra o framework do projeto e ponha o script do Umami uma vez só, no layout base que todas as
   páginas usam, com defer, data-website-id, data-domains com os domínios de produção e
   data-exclude-search="true". Não carregue o script em ambiente local/de teste (use a variável de
   ambiente que o projeto já usar para isso).
2. Se o projeto tem Content-Security-Policy, libere o domínio do Umami em script-src e connect-src.
3. Se o projeto já tem uma camada de analytics (interface, adapter, hook), implemente o Umami atrás
   dela em vez de chamar window.umami espalhado pelo código.
4. Liste os eventos importantes do produto (cadastro, compra, clique no botão principal...) e me
   proponha nomes curtos em minúsculas antes de implementar; depois use umami.track(nome, dados) ou
   data-umami-event. Nunca mande nome, e-mail, telefone, documento ou ids de cliente.
5. Se o site tem política de privacidade, me diga o que acrescentar (Umami, sem cookies, onde roda).
6. Teste: abra o site, confira na aba de rede o POST /api/send com status 200 e me diga onde ver a
   visita no painel (Realtime).
```

### 3. Integrar num app (iOS, Android, Flutter, React Native)

```text
Quero medir este app com o meu Umami, que está em https://<analytics.suaempresa.com.br>.
O Website ID do app é <uuid>. Não existe SDK oficial: o app manda POST para /api/send.
O formato está no README de https://github.com/didisouzacosta/umami-cloudflare, seção
"Integrar: app (iOS, Android e outros)". Leia antes.

Faça:
1. Descubra a plataforma (Swift/SwiftUI, Kotlin/Compose, Flutter, React Native/Expo) e crie um
   cliente pequeno de analytics (ex.: Analytics.screen(nome) e Analytics.event(nome, dados)), atrás de
   uma interface, para poder trocar ou desligar em teste.
2. Cada envio é um POST JSON {"type":"event","payload":{...}} com website, hostname
   "<app.suaempresa.com.br>", url no formato "/tela", title, language, screen (tamanho da tela em
   pontos, "LARGURAxALTURA"), name e data só nos eventos, e id = UUID gerado na primeira abertura e
   guardado no aparelho (não use IDFA/AAID nem nada pessoal).
3. Header User-Agent no formato "NomeDoApp/versão (modelo; sistema versão)". Sem isso o Umami pode
   descartar como robô.
4. Envio em segundo plano, sem bloquear a interface, com timeout curto; se falhar, descarte ou guarde
   numa fila pequena (até ~50 eventos) e tente de novo quando houver rede. Nada de travar o app.
5. Registre a visualização de tela em cada tela principal (no ponto de navegação central, não em cada
   tela na mão, se o projeto permitir) e me proponha os eventos de negócio antes de implementar.
   Nunca mande nome, e-mail, telefone ou ids de cliente.
6. Desligue em debug/testes por configuração, e respeite um "não quero ser medido" se o app tiver.
7. Se o app publica nas lojas, me diga o que declarar (App Store: "Dados de uso" não vinculados à
   pessoa; Google Play: seção de segurança dos dados).
8. Teste num simulador/emulador e me diga onde conferir no painel (Realtime).
```

### 4. Atualizar com o Umami oficial

```text
Este repositório é um fork do Umami para a Cloudflare. Atualize com o Umami oficial:
1. git remote add upstream https://github.com/umami-software/umami.git (se ainda não houver) e
   git fetch upstream --tags.
2. Faça merge da última versão estável (tag vX.Y.Z) numa branch nova, resolva conflitos mantendo as
   mudanças da Cloudflare descritas no CLOUDFLARE.md (OpenNext, Prisma runtime cloudflare,
   cloudflare/worker.ts, wrangler*.jsonc, scripts build/deploy do package.json).
3. Rode pnpm install, pnpm build e confira se o pacote continua abaixo de 10 MB compactado.
4. Me mostre as migrations novas (prisma/migrations) antes de aplicar e o que muda.
5. Só publique depois do meu OK.
```

## Operação: atualizar, backup e custo

- **Atualizar:** prompt 4 acima, ou `git fetch upstream --tags && git merge vX.Y.Z`, `pnpm build` e
  deploy. Migrations novas rodam no deploy se houver `DIRECT_DATABASE_URL`; senão, rode `db:migrate`.
- **Backup:** o banco é o que importa (o Worker se recria do código). Ligue o backup do provedor
  (PlanetScale e Neon têm) ou agende um `pg_dump`. Guarde o `APP_SECRET` num lugar seguro.
- **Logs:** Workers → `umami` → Observability (logs de tudo, traces em 10%).
- **Custo:** Workers Paid (US$ 5/mês, inclui 10 milhões de pedidos) + o plano do banco. Cada visita
  são um ou dois pedidos ao Worker (o `script.js` vem dos assets, sem custo de Worker).

## Mais de uma instalação (pessoal e empresa)

Cada instalação é um Worker, um Hyperdrive e um banco separados, e cada uma tem o seu arquivo de
configuração:

```text
wrangler.jsonc            modelo genérico (o que o botão usa)
wrangler.adriano.jsonc    instalação pessoal (analytics.adrianosouzacosta.com.br)
wrangler.empresa.jsonc    exemplo: copie o pessoal e troque name, domínio, id do Hyperdrive e região
```

Em cada cópia, troque também o `service` do `WORKER_SELF_REFERENCE` pelo `name` novo, e crie um script
no `package.json` como `"deploy:cf:empresa": "node cloudflare/migrate.mjs && opennextjs-cloudflare deploy --config wrangler.empresa.jsonc"`.
Os segredos são por Worker: `npx wrangler secret put APP_SECRET --config wrangler.empresa.jsonc`.

Também dá para ter um Umami só, com uma equipe (Settings → Teams) para cada lado. Separar em duas
instalações vale quando os dados da empresa não podem morar junto com os pessoais.

## Limites conhecidos

- Evento com `ip` no payload (mandado do servidor) fica sem localização: não há base MaxMind no Worker.
- O passo `build:prisma:client` (usado pelas imagens Docker) não funciona com o runtime `cloudflare`;
  o `build` daqui não usa.
- O `build` deste fork é o da Cloudflare. O build do Umami para Node continua em `pnpm build:node`.
- Sem Redis nem ClickHouse: tudo vai para o Postgres, o que atende bem até milhões de eventos por mês.

## Licença

MIT, como o Umami original. Umami é de [Umami Software](https://umami.is); este fork só adapta para a
Cloudflare.
