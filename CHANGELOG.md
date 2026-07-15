# Changelog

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
