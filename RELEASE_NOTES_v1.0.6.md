# StreamLurk v1.0.6

Release de fechamento definitivo do Auto Update no Windows, com foco em confiabilidade da troca de versao sem intervencao manual.

## Escopo desta release

- Validar o fluxo real de atualizacao automatica de ponta a ponta.
- Endurecer o pre-install para impedir bloqueios por processos orfaos.
- Aumentar a observabilidade para diagnostico preciso em caso de falha.

## Melhorias tecnicas

- Encerramento proativo de processos relacionados ao app/update antes da instalacao.
- Rodadas de encerramento + espera robusta para liberar handles de arquivos da instalacao anterior.
- Instrumentacao de erro com stack, etapa, processo, PID e contexto operacional.
- Ajustes no validador E2E para ciclos limpos sem reaproveitar processos/logs antigos.

## Resultado esperado

- Upgrade de v1.0.5 para v1.0.6 sem erro de desinstalacao.
- Sem codigo 2 em NSIS.
- Reinicio automatico apos instalacao.
- Confirmacao de `app.getVersion()` em 1.0.6.
