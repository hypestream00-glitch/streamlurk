# StreamLurk v1.0.2

Esta versão entrega atualização automática completa para Windows com fluxo guiado no próprio aplicativo.

## O que foi implementado

- Provedor oficial de atualização: GitHub Releases (electron-updater).
- Verificação silenciosa ao iniciar o aplicativo.
- Modal de atualização com:
  - Atualizar agora
  - Lembrar depois
- Download de atualização por consentimento do usuário.
- Barra de progresso com:
  - porcentagem
  - velocidade
  - bytes transferidos
- Validação de integridade via latest.yml/sha512 do electron-updater.
- Instalação automática e reinício automático após download concluído.
- Sem mensagens quando não há atualização.
- Falhas registradas em log sem interromper o app.
- Painel de configurações com versão atual, última verificação e ação de verificação manual.
- Menu nativo com Ajuda -> Verificar atualizações.

## Arquivos de update exigidos na release

- latest.yml
- StreamLurk-1.0.2-x64.exe
- StreamLurk-1.0.2-x64.exe.blockmap

## Compatibilidade

- Windows 10
- Windows 11
