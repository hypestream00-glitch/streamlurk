# Changelog

## v1.0.7 - 2026-07-16

Release focada exclusivamente na integracao de handoff entre electron-updater e NSIS para validacao final do Auto Update em Windows.

### Principais pontos

- Ajuste de integracao no fluxo de instalacao automatica para evitar conflito entre estrategias de install-on-quit e quitAndInstall explicito.
- Parametrizacao e log detalhado da chamada `quitAndInstall(isSilent, isForceRunAfter)` para rastreabilidade completa do handoff.
- Remocao de encerramento agressivo no evento `before-quit-for-update` para nao interromper o takeover do instalador.
- Instrumentacao adicional do handoff updater->installer com coleta de metadados do binario e sinais de seguranca do Windows.
- Modo diagnostico manual preservado para comparacao direta com o fluxo `quitAndInstall`.

## v1.0.6 - 2026-07-16

Release operacional para fechamento definitivo do Auto Update em Windows, com foco em eliminacao de falhas de desinstalacao por arquivo em uso (codigo 2).

### Principais pontos

- Hardening do fluxo de instalacao com varredura e encerramento de processos relacionados antes do `quitAndInstall()`.
- Encerramento em rodadas com espera estendida para liberar handles de arquivo antes da troca de binarios.
- Instrumentacao adicional para diagnostico: stack completa, etapa de falha, processos bloqueadores e contexto do instalador.
- Ajustes no validador E2E para limpeza de processos orfaos entre ciclos, sem remover dados legitimos de sessao.
- Validacao alvo: ciclo real de atualizacao v1.0.5 -> v1.0.6 em ambiente limpo.

## v1.0.3 - 2026-07-15

Versao tecnica temporaria para validar o fluxo completo de Auto Update em ambiente real.

### Principais pontos

- Corrige o handler legado de download para acionar o download real da atualizacao.
- Ajusta o fluxo de instalacao para `quitAndInstall()` silencioso no NSIS.
- Adiciona modal de consentimento de update no renderer para o clique explicito de atualizacao.
- Registra logs de verificacao, download, update-downloaded, before-quit-for-update, before-quit, will-quit e instalacao.
- Mantem provider GitHub Releases, `latest.yml`, `blockmap` e assinatura SHA512 padronizados pelo electron-builder.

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
