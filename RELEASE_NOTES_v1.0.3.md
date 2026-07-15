# StreamLurk v1.0.3

Versao tecnica temporaria para validar o Auto Update de ponta a ponta em ambiente real.

## O que esta sendo validado

- Detecao silenciosa de atualizacao ao abrir o app.
- Modal de consentimento com botao "Atualizar".
- Download, progresso, integridade e update-downloaded.
- Instalacao via `quitAndInstall()` com NSIS.
- Reabertura automatica e confirmacao da nova versao.

## Observacoes tecnicas

- Provider: GitHub Releases.
- Distribuicao: NSIS x64.
- Arquivos esperados: `latest.yml`, `blockmap`, instalador e checksum SHA256.
- Esta release existe para prova operacional do mecanismo de update.