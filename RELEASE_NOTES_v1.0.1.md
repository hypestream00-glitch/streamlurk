# StreamLurk v1.0.1 (Hotfix)

Este hotfix corrige definitivamente o encerramento intermitente do renderer observado em cenarios de smoke test.

## O que foi corrigido

- Recuperacao de renderer via recriacao controlada da BrowserWindow principal.
- Filtro de falhas transitorias de navegacao (`ERR_ABORTED` e `ERR_FAILED`) para evitar recovery indevido.
- Ajuste de ciclo de vida para nao reabrir janela durante shutdown legitimo.
- Tratamento de `render-process-gone` limitado ao renderer principal.
- Tratamento de `child-process-gone` para subprocessos recuperaveis (`GPU` e `Utility`) sem classificar como crash fatal.

## Validacao de estabilidade

- 50/50 ciclos completos aprovados.
- 0 `render-process-gone`.
- 0 `process-gone`.
- 0 crash de GPU.
- 0 crash de Network Service.

## Artefatos esperados

- `StreamLurk-1.0.1-x64.exe`
- `latest.yml`
- `StreamLurk-1.0.1-x64.exe.blockmap`
- `SHA256SUMS.txt`
