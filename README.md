# StreamLurk — Módulo 1: base do projeto

Monorepo pnpm com a base compilável do StreamLurk. Ainda **sem** login, dashboard,
Supabase ou WebViews de lives — apenas o esqueleto de build funcionando ponta a ponta:
Electron (main + preload + renderer) + React + TypeScript + Vite + Tailwind, com
ESLint e Prettier configurados para o monorepo inteiro.

## Estrutura

```
streamlurk/
├─ apps/
│  └─ desktop/              # App Electron
│     ├─ electron.vite.config.ts
│     ├─ tailwind.config.js
│     ├─ postcss.config.js
│     └─ src/
│        ├─ main/           # Processo principal (bootstrap da janela)
│        ├─ preload/        # Bridge isolada (contextBridge)
│        └─ renderer/       # App React
├─ packages/
│  └─ shared/                # Pacote puro (sem Electron/React) — futura base
│                             # também para um app mobile
├─ eslint.config.js
├─ tsconfig.base.json
└─ pnpm-workspace.yaml
```

## Requisitos

- Node.js >= 20
- pnpm >= 9 (`npm install -g pnpm`)

## Instalação

```bash
pnpm install
```

## Rodando em desenvolvimento

```bash
pnpm dev
```

## Outros comandos

```bash
pnpm typecheck   # checa os tipos em todos os pacotes do monorepo
pnpm lint        # ESLint no monorepo inteiro
pnpm format      # Prettier
pnpm build       # build de produção do app desktop
```

## Auto update (electron-updater)

Guia oficial de publicação para manter atualização automática funcionando:

- [docs/AUTO_UPDATE_RELEASE_PROCESS.md](docs/AUTO_UPDATE_RELEASE_PROCESS.md)

## O que este módulo entrega

- Monorepo pnpm (`apps/*`, `packages/*`) com TypeScript estrito compartilhado.
- `@streamlurk/shared`: pacote isolado, sem dependência de Electron ou React,
  pronto para crescer com contratos e tipos de domínio nos próximos módulos.
- `@streamlurk/desktop`: Electron + Vite (via `electron-vite`) com os três
  processos configurados (main, preload, renderer) e hardening de segurança
  básico na janela (`contextIsolation`, `sandbox`, `nodeIntegration: false`).
- React 18 + Tailwind funcionando no renderer, validado importando uma
  constante do pacote `shared` (prova de que o alias entre pacotes funciona).
- ESLint (flat config) + Prettier configurados para todo o monorepo.

## Próximo módulo

Módulo 2 em diante: camada de serviços/contratos, integração com Supabase,
`SlotManager` (lazy loading de WebViews) e a UI da grade de 15 slots.

---

## Módulo 3 — Autenticação

Sistema de autenticação completo via Supabase Auth: login por email/senha,
cadastro com código de convite obrigatório, papéis (`admin`/`user`), status de
aprovação (`pending`/`approved`/`blocked`) e estrutura de licenças (sem
pagamentos ainda).

### Configuração do Supabase

1. Crie um projeto em [supabase.com](https://supabase.com).
2. No SQL Editor, rode `supabase/migrations/0002_auth_invites_licenses.sql`
   e depois `supabase/migrations/0003_slots.sql` (nessa ordem — a segunda
   depende da tabela `profiles` criada pela primeira).
3. Copie `apps/desktop/.env.example` para `apps/desktop/.env` e preencha:
   ```
   SUPABASE_URL=https://SEU-PROJETO.supabase.co
   SUPABASE_ANON_KEY=sua-anon-key
   ```
4. Use o convite semente `STREAMLURK-FOUNDER` (trocar antes de produção) para
   criar a primeira conta. Ela nasce com `status = pending`; aprove manualmente
   no banco (`update profiles set status = 'approved', role = 'admin' where ...`)
   para liberar o acesso e criar o primeiro admin.

### O que este módulo entrega

- `packages/shared`: tipos/schemas Zod de `Profile`, `License`, `Invite`,
  `AuthSession`, contratos `IAuthService`/`ILicenseService` e os canais IPC.
- `apps/desktop/src/main`: `SupabaseAuthService` e `SupabaseLicenseService`
  implementando esses contratos, `ServiceContainer` fazendo o wiring, e
  `registerIpcHandlers` ligando tudo aos canais IPC.
- Telas: Login, Cadastro (com convite), Recuperar Senha, Aguardando Aprovação
  e Conta Bloqueada — mesmo tema escuro/verde do Dashboard.
- `App.tsx` decide automaticamente qual tela mostrar com base no status da
  sessão: `checking` → splash, `unauthenticated` → fluxo de login/cadastro,
  `pending` → aguardando aprovação, `blocked` → conta bloqueada, `approved` →
  Dashboard (Módulo 2).
- Cadastro sem convite válido é impossível: a validação e o consumo do código
  acontecem atomicamente no banco (trigger `handle_new_user`), não na UI.

---

## Módulo 5 — Sistema de Lives (estrutura)

O núcleo do StreamLurk: toda a arquitetura de Lives, ainda sem conexão com a
Kick e sem carregar nenhuma WebView real — apenas a estrutura completa,
pronta para receber o player em um módulo futuro.

### Classes (main process, `apps/desktop/src/main`)

- **`SlotManager`** (`slots/`) — fonte única da topologia dos 15 slots (id,
  se é premium). Não guarda estado de live.
- **`LiveRepository`** (`services/live/`) — implementação em memória usada
  apenas no modo demo (Supabase não configurado). Implementa
  `ILiveRepository`; a implementação real é `SupabaseLiveRepository`
  (`services/supabase/`), que persiste no Supabase e assina Realtime para
  refletir mudanças de outras sessões. O `LiveManager` escolhe qual delas
  usar com base no mesmo `isDemoMode` do `ServiceContainer`.
- **`WebViewManager`** (`services/live/`) — ciclo de vida das views que um
  dia vão renderizar cada live. Implementa `IWebViewManager`; hoje é um
  stub estrutural que só controla estado (`isLoaded`/`isMuted`), sem criar
  nenhuma `WebContentsView` real.
- **`WebViewManager`** (`services/live/`) — ciclo de vida real das
  `WebContentsView` que renderizam cada live (ver Módulo 6). Implementa
  `IWebViewManager`; cria a view só quando o slot é aberto e a destrói por
  completo ao fechar.
- **`LiveService`** (`services/live/`) — regras de negócio: valida o slot
  via `SlotManager`, persiste via `ILiveRepository`, orquestra o
  `WebViewManager` e emite `LiveEvent` para quem estiver inscrito — inclusive
  mudanças que chegam de fora (Realtime), via `repository.onExternalChange`.
  Depende apenas das interfaces (Dependency Inversion).
- **`LiveManager`** (`services/live/`) — fachada única que monta as quatro
  peças acima e expõe uma API simples para o IPC (`getAll`, `updateConfig`,
  `toggleMute`, `requestLoad`, `requestUnload`, `reload`, `refreshStatus`,
  `onUpdate`).

### Tipos e contratos (`packages/shared`)

- `Live` (id, slot, platform, channel, streamerName, status, title,
  thumbnail, viewerCount, isPremium, isEnabled, isMuted, isLoaded, loadedAt,
  lastUpdate) e `LiveStatus` (`empty`/`offline`/`live`/`loading`/`error`) —
  todos com schema Zod. `channel`/`streamerName`/`isPremium`/`isEnabled` são
  os únicos campos persistidos no Supabase (tabela `slots`); o resto é
  estado de runtime local a cada instância do app.
- `SlotConfigPatch` — subconjunto de `Live` que o painel admin edita.
- `LiveEvent` — eventos de domínio (`live:updated`, `live:error`).
- `ISlotManager`, `ILiveRepository`, `IWebViewManager`, `ILiveService` — os
  4 contratos que tornam cada peça substituível independentemente.

### Comunicação Dashboard ↔ Lives ↔ Painel Admin

`store/livesStore.ts` no renderer é a fonte única de estado, consumida por
quatro lugares ao mesmo tempo: o `Header` (contador de "lives
configuradas"), a `LivesPage` da comunidade, a `AdminLivesPage` e cada
`AdminSlotCard`. O `bootstrap()` é idempotente — não importa quantos
componentes montem e chamem `bootstrap()`, a busca inicial e a assinatura do
evento `lives:updated` só acontecem uma vez.

Fluxo: Admin edita um campo → `AdminSlotCard` chama `updateConfig` (com
debounce para texto, imediato para os toggles) → IPC → `LiveManager` →
`LiveService` valida e persiste no Supabase → `SupabaseLiveRepository`
escreve na tabela `slots` → o Realtime do Supabase notifica TODAS as
instâncias do app conectadas (inclusive as de outros usuários) →
`SupabaseLiveRepository.onExternalChange` dispara → `LiveService` emite
`live:updated` → IPC → todos os componentes inscritos (Header, LivesPage,
AdminLivesPage) atualizam automaticamente, em tempo real, sem F5 — mesmo em
instâncias diferentes do app.

### Próximo módulo

A única peça que falta para lives reais é a implementação concreta de
`WebViewManager` (criando `WebContentsView` de verdade) e a integração com
a API da Kick — como tudo já depende só das interfaces, essa troca não
deve exigir mudanças em `LiveService`, no IPC ou na UI.

---

## Módulo 6 — WebViews reais

O `WebViewManager` deixou de ser um stub: agora cria `WebContentsView` de
verdade (a API mais moderna do Electron para isso — nada de `<iframe>` nem
da tag `<webview>`, que está em modo de manutenção) e abre lives reais da
Kick dentro do app.

### O que mudou

- **`WebViewManager`** (`main/services/live/`) — cada slot carregado tem sua
  própria `WebContentsView`, criada só quando o usuário clica em "Abrir"
  (lazy loading real). Ao fechar, a view é removida da janela e toda
  referência é derrubada — não existe um `destroy()` público para
  `WebContentsView`; soltar a última referência é o que libera o processo
  de renderização e a memória. `webPreferences` mantém
  `contextIsolation`/`sandbox`/`nodeIntegration: false` e
  `backgroundThrottling: true`.
- **Sincronização de posição** — como a `WebContentsView` é uma camada
  nativa acima da janela (não faz parte da árvore DOM), o hook
  `useWebViewMount` mede a posição do card via `ResizeObserver` + scroll +
  resize (com throttle por `requestAnimationFrame`) e manda os bounds para o
  main por um canal IPC *fire-and-forget* (`lives:set-bounds`, via
  `.send`/`.on`, sem o overhead de uma Promise a cada atualização).
- **Lazy loading estendido** — além de só criar a view quando o slot é
  aberto, se o card rolar para fora da tela os bounds são zerados (a
  Electron para de compositar aquela view) em vez de recalculados a cada
  frame; e ao navegar para outra tela (Dashboard, por ex.) a view é
  escondida (bounds zerados) sem ser destruída, então ao voltar para Lives
  ela reaparece instantaneamente, sem recarregar.
- **Controles por slot**: Abrir, Fechar, Recarregar (`webContents.reload()`
  de verdade) e Atualizar (placeholder para o futuro polling de status da
  API da Kick) como botões dedicados; Mutar/Desmutar como um único botão de
  alternância (aplica `webContents.setAudioMuted()` na view real).
- **Indicadores**: ponto de status (carregando/ao vivo/offline/erro) e
  "tempo carregado" (`useElapsedLabel`, calculado a partir do novo campo
  `loadedAt` do `Live`, que também ganhou suporte em `packages/shared`).

### Limitação conhecida

Os bounds não são recortados contra o cabeçalho do app quando um card fica
parcialmente atrás dele durante o scroll (só contra as bordas da janela) —
um ajuste fino de clipping fica para um próximo módulo de polimento.

---

## Login com a Kick (OAuth 2.1 + PKCE)

⚠️ **Os endpoints em `main/services/kick/kickOAuthConfig.ts` não foram
verificados ao vivo contra docs.kick.com** — as ferramentas de navegação
não estavam disponíveis quando isso foi escrito. Confirme antes de usar em
produção; é um único arquivo para ajustar se algo estiver errado.

### Como funciona

1. Usuário clica "Entrar com Kick" → o app abre a URL de autorização no
   navegador padrão do sistema (nunca uma janela embutida do Electron —
   RFC 8252 desaconselha embutir OAuth em user-agents controlados pelo app).
2. A Kick redireciona para
  `https://ezbsdzngtxdznnrjktid.supabase.co/functions/v1/kick-callback?code=...&state=...`.
  A Edge Function `kick-callback` então responde com `302` para
  `streamlurk://auth/kick/callback?...`, e o SO abre o StreamLurk de volta
  (macOS via `open-url`, Windows/Linux via argumento de linha de comando).
3. O main process troca `code` por `access_token`/`refresh_token`
   diretamente com a Kick (`client_secret` nunca sai do main process).
4. Como a Kick não é um provider nativo do Supabase Auth, `KickAuthBridge`
   cria um usuário "espelho" em `auth.users` (email sintético, nunca usado
   para envio) vinculado 1:1 ao `kick_user_id`, e gera uma sessão real via
   magic link administrativo — isso faz `auth.uid()` funcionar normalmente
   em todas as políticas RLS já existentes, sem reescrever nenhuma.
5. Tokens da Kick são criptografados (AES-256-GCM) antes de ir para
   `kick_accounts` — o Postgres nunca vê o texto plano.
6. Primeiro login: `status = 'pending'`. Depois de aprovado por um admin,
   o app libera o acesso normalmente.

### Login por email/senha

Continua existindo como fallback administrativo — na tela de login, "Sou
admin e uso email/senha" revela o formulário antigo. Nada nesse fluxo mudou.

### Variáveis de ambiente

Além de `SUPABASE_URL`/`SUPABASE_ANON_KEY`, adicione ao `.env`:

```
SUPABASE_SERVICE_ROLE_KEY=   # Project Settings > API > service_role
KICK_CLIENT_ID=
KICK_CLIENT_SECRET=
KICK_REDIRECT_URI=https://ezbsdzngtxdznnrjktid.supabase.co/functions/v1/kick-callback
KICK_ELECTRON_REDIRECT_URI=streamlurk://auth/kick/callback
KICK_TOKEN_ENCRYPTION_KEY=   # 32 bytes em base64, ver .env.example
KICK_STATE_SECRET=           # mesmo valor usado na Edge Function
```

### Configurar no Kick Developer Portal

1. Acesse a área de desenvolvedor da Kick e crie uma aplicação OAuth.
2. Registre o redirect URI exatamente como `https://ezbsdzngtxdznnrjktid.supabase.co/functions/v1/kick-callback`.
3. Copie o Client ID/Secret gerados para `KICK_CLIENT_ID`/`KICK_CLIENT_SECRET`.
4. Deploy da Edge Function em `supabase/functions/kick-callback` e defina os secrets
   `KICK_CLIENT_SECRET`, `KICK_STATE_SECRET` e `KICK_ELECTRON_REDIRECT_URI` no projeto Supabase.
5. Confirme os escopos disponíveis e ajuste `scopes` em `kickOAuthConfig.ts`
   se o nome usado ali (`user:read`) não existir na sua aplicação.

### Testando

1. Rode as migrations `0002` → `0003` → `0004`, nessa ordem.
2. Preencha o `.env` com as 5 variáveis novas.
3. `pnpm dev`, clique em "Entrar com Kick", autorize no navegador.
4. Confira no Supabase: uma linha nova em `profiles` (`status = 'pending'`)
   e outra em `kick_accounts`.
5. Aprove manualmente
   (`update profiles set status = 'approved' where id = '...'`) e recarregue
   o app — deve liberar o acesso.

### Pendências conhecidas

- **Endpoints não verificados ao vivo** — prioridade #1 antes de produção.
- **Edge Function**: o fluxo agora usa um callback HTTPS via Supabase Edge Function;
  se quiser testar localmente, faça o deploy da função em `supabase/functions/kick-callback`.
- **`AdminUsersPage` ainda usa dados mockados** (Módulo 4) — aprovar/
  bloquear usuários hoje só funciona via SQL direto.
- **Renovação de token**: `KickOAuthClient.refreshToken()` existe mas ainda
  não é chamado automaticamente em nenhum lugar.
