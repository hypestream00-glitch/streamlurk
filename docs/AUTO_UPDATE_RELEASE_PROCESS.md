# Processo oficial de Auto Update (Windows)

Este documento descreve como publicar novas versões do StreamLurk para que o aplicativo atualizado via electron-updater funcione sem que o usuário precise abrir o GitHub manualmente.

## Pré-requisitos

- Versionamento semântico válido no app desktop (ex.: 1.0.2, 1.0.3).
- Build gerado com electron-builder e publish provider GitHub configurado.
- Release publicada como release normal (não draft) no repositório oficial.

## Arquivos obrigatórios na GitHub Release

Para cada versão, publique obrigatoriamente:

1. StreamLurk-VERSAO-x64.exe
2. latest.yml
3. StreamLurk-VERSAO-x64.exe.blockmap

Arquivos recomendados adicionais:

1. SHA256SUMS.txt
2. RELEASE_NOTES_vVERSAO.md

Sem os três arquivos obrigatórios, o auto update não consegue detectar/baixar a atualização corretamente.

## Fluxo de publicação de versão

1. Atualizar versão em apps/desktop/package.json.
2. Rodar build e pacote:

```powershell
pnpm --filter @streamlurk/shared build
pnpm --filter @streamlurk/desktop dist:win
```

3. Validar presença dos artefatos em apps/desktop/dist:

- latest.yml
- StreamLurk-VERSAO-x64.exe
- StreamLurk-VERSAO-x64.exe.blockmap

4. Gerar checksums (recomendado):

```powershell
Get-FileHash .\apps\desktop\dist\StreamLurk-VERSAO-x64.exe -Algorithm SHA256
```

5. Commit + tag semântica (ex.: v1.0.2) + push.
6. Criar GitHub Release com os arquivos obrigatórios.
7. Marcar a release como latest.

## Comportamento esperado no app

- Na inicialização: verificação silenciosa de atualização.
- Se houver versão nova: modal com Atualizar agora / Lembrar depois.
- Atualizar agora: download automático com progresso (porcentagem + velocidade), validação de integridade, instalação e reinício automáticos.
- Se não houver atualização: nenhuma mensagem para o usuário.
- Em erro: registrar no log e seguir execução normal.

## Compatibilidade suportada

- Windows 10
- Windows 11

## Checklist rápido por release

1. Versão semântica incrementada.
2. latest.yml presente.
3. Instalador x64 presente.
4. blockmap presente.
5. Release publicada como latest.
6. Teste de atualização vN -> vN+1 validado.
