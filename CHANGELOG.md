# Changelog

## v1.0.2 - 2026-07-15

Atualização focada em auto update completo via GitHub Releases, sem necessidade de download manual pelo usuário.

### Auto update completo

- `electron-updater` configurado com GitHub Releases como provedor oficial.
- Verificação silenciosa de atualização no startup.
- Nova janela de atualização com CTA explícito:
	- `Atualizar agora`
	- `Lembrar depois`
- Download iniciado apenas por consentimento do usuário.
- Progresso em tempo real com porcentagem, velocidade e bytes transferidos.
- Instalação automática e reinício automático após download concluído.
- Fluxo sem mensagem quando não há atualização disponível.
- Erros de atualização mantidos em log sem interromper o funcionamento do app.

### UX e operação

- Painel de configurações atualizado com:
	- Versão atual
	- Última verificação
	- Botão `Verificar atualizações`
- Novo item de menu nativo:
	- `Ajuda -> Verificar atualizações`
- Documentação oficial de release para auto update em `docs/AUTO_UPDATE_RELEASE_PROCESS.md`.

## v1.0.1 - 2026-07-15

Hotfix de estabilidade focado exclusivamente em eliminar encerramentos intermitentes do renderer.

### Correções de estabilidade

- BrowserWindow: recuperacao de falha do renderer mudou de `reload()` para recriacao controlada da janela principal, evitando cascata de falhas durante transicoes de navegacao.
- did-fail-load: filtragem de falhas transitórias (`ERR_ABORTED` e `ERR_FAILED` em transicoes interrompidas) para nao disparar recovery agressivo indevido.
- Electron lifecycle: recovery de `window-all-closed` agora respeita estado real de shutdown para nao reabrir janela durante encerramento legitimo.
- render-process-gone: listener global agora considera apenas a WebContents da janela principal como sinal critico.
- child-process-gone: subprocessos `GPU` e `Utility` recuperaveis deixaram de ser tratados como crash fatal de app.
- Script de estabilidade endurecido para 50 ciclos com contadores estritos de `render-process-gone`, `process-gone`, crash de GPU e crash de Network Service.

### Validacao

- 50/50 ciclos aprovados em instalacao, abertura, login, fechamento e reabertura.
- 0 `render-process-gone`.
- 0 `child-process-gone`.
- 0 crash de GPU.
- 0 crash de Network Service.
- `strictApproved=true` no resumo de estabilidade.

## v1.0.0 - 2026-07-15

Primeira versao oficial do StreamLurk.

### Principais melhorias

- Fluxo de autenticacao Kick OAuth estabilizado com callback por deep link e recuperacao de tentativa.
- Fila de deep links no processo principal para tratar callbacks em startup e segunda instancia com consistencia.
- Modo de diagnostico via `--diagnostics` com relatorio estruturado de runtime, protocolo, conectividade e erros recentes.
- Hardening de startup com tratamento de falhas de renderer/preload e logs de boot mais detalhados.
- IPC registrado de forma deterministica antes da criacao da janela principal para reduzir condicoes de corrida.
- Instrumentacao de ciclo completo (startup, preload, renderer, callback, dashboard, process-gone, fail-load) para analise de estabilidade.
- Smoke automatizado de estabilidade com 20 ciclos validados sem crash no criterio de aceite.
- Melhoria de seguranca de distribuicao: runtime env com apenas chaves publicas necessarias e sem segredos privilegiados.
- Build e distribuicao Windows com instalador NSIS, `latest.yml` e `blockmap` para auto-update.
