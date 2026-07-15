# StreamLurk - Guia rapido de instalacao e teste (Windows)

## Arquivos gerados
- Instalador (NSIS): apps/desktop/dist/StreamLurk-0.1.20-x64.exe
- Versao portatil: apps/desktop/dist/StreamLurk-0.1.20-portable.exe

## Opcao 1 - Instalador
1. Execute `StreamLurk-0.1.20-x64.exe`.
2. Siga o assistente de instalacao (Next -> Install).
3. Abra o StreamLurk pelo atalho criado.

## Opcao 2 - Portatil
1. Execute `StreamLurk-0.1.20-portable.exe`.
2. Escolha uma pasta para extrair/rodar.
3. Abra `StreamLurk.exe` dentro da pasta gerada.

## Checklist de teste rapido
1. Login no app (sem alterar OAuth).
2. Em Admin > Lives, salvar um canal em um slot.
3. Ir para Lives e confirmar que o slot abre player automaticamente.
4. No topo, mudar "Qualidade" para 160p/360p/480p/720p/Auto.
5. Clicar em "Aplicar em todos" e confirmar reload + tentativa de aplicar qualidade nos slots abertos.
6. Testar botoes Abrir e Recarregar em pelo menos 1 slot.

## Logs esperados (DevTools/console)
- [live:quality] global quality updated
- [live:quality] apply-to-open-slots
- [webview:quality] applied
- [webview:quality] failed (se layout do player mudar)

## Observacoes
- A preferencia de qualidade e salva localmente no computador (localStorage do renderer).
- Se a UI da Kick mudar, a automacao tenta fallback e registra warning em log sem quebrar os slots.
