# Release Notes - v1.0.7

Data: 2026-07-16

## Objetivo desta release

Validar definitivamente o Auto Update de ponta a ponta em Windows, focando exclusivamente no handoff entre `electron-updater` e instalador NSIS.

## Mudancas incluidas

- Ajuste de integracao para usar handoff explicito via `quitAndInstall` sem estrategia concorrente de install-on-quit.
- Revisao dos parametros de handoff com log explicito:
  - `isSilent`
  - `isForceRunAfter`
- Ajuste no ciclo de encerramento para nao interferir no takeover do instalador em `before-quit-for-update`.
- Instrumentacao de diagnostico do handoff updater -> instalador:
  - instante da chamada
  - metadados do binario alvo
  - sinais de ambiente Windows
- Modo de diagnostico manual para comparacao com o fluxo automatico.

## Escopo

Esta versao contem apenas ajustes relacionados ao Auto Update (harness e integracao updater/NSIS), sem alteracoes funcionais nas areas de player, login, Supabase, RLS, slots ou filas.

## Artefatos esperados

- `StreamLurk-1.0.7-x64.exe`
- `StreamLurk-1.0.7-x64.exe.blockmap`
- `latest.yml`
- `SHA256SUMS.txt`
- Este documento de release notes
