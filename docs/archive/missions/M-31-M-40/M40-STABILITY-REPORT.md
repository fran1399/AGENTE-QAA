# M-40 - Estabilidad y concurrencia

## Evidencia

- Suite completa serial: **567/567 PASS**.
- Suite completa paralela: **567/567 PASS** en la ultima corrida.
- Referencia previa: multiples corridas completas paralelas verdes; flakes historicos de teardown Firefox/M30 que pasaban aislados.

## Causas corregidas

- Descubrimiento Playwright demasiado amplio (`testDir`): acotado a los specs de la corrida.
- Colisiones de puertos: reservas entre workers.
- Mapeo de resultados relativo al testDir efectivo.

## Riesgo residual

Flakes de infraestructura bajo carga (Firefox teardown / recursos). Clasificacion: `TEST_INFRASTRUCTURE`, causa raiz `INSUFFICIENT_EVIDENCE`. No se redujeron workers ni tests. Se recomienda instrumentacion continua; una corrida verde no prueba estabilidad perfecta.
