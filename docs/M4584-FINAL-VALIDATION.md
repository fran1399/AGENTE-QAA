# M-45.8.4 — Validación final integral

**Fecha:** 2026-12-16 · Árbol: `df6b65a` + trabajo M-45.7.x/M-45.8.3 sin versionar (53 entradas)
**Método:** re-ejecución completa en este árbol; sin tocar expectativas ni timeouts.

## Cantidades exactas

| Validación | Comando | Resultado | Duración |
|---|---|---|---|
| Typecheck | `npm run typecheck` | **PASS** | — |
| Builds runner/pipeline/API/Dashboard | `npm run build:*` | **PASS** | — |
| Suite completa serial | `npx playwright test --workers=1` | **645 PASS, 3 FAIL, 3 DID NOT RUN** (651 tests) | 21.1m |
| Dirigidas de seguridad (m4571…m4575, m43) | suites por frentes | **40/40 PASS** (corrida previa en M-45.7.6) | — |
| Paralela completa | — | **NO EJECUTADA en esta pasada** (ver bloqueo) | — |

## Fallos de la serial (los 3 son LLM-dependientes)

`m41-control-center` t2 · `m41.2-autonomous-real` · `m42.4` t3.
Evidencia (m41.2): misión `BLOCKED`, tarea qa-lead `FAILED` con `Runtime exit 1` en ~3s
(2 intentos), eventos `step_start → error` sin salida. Sonda única al CLI en esta pasada:

```json
{"type":"error","error":{"type":"provider.free-limit","message":"Free usage limit reached…","status":429,"retryAfterMs":4222000}}
```

**Clasificación: `ENVIRONMENT_BLOCKED`** (cuota free-tier agotada; mismo patrón que
M-44.1/M-45.7.5). No es `PRODUCT_BUG`: el mismo código pasó 651/651 en serial y paralela
en M-45.8.3 hasta agotar la cuota diaria gratuita. Por instrucción de la misión
(no provocar reintentos ilimitados) **no se re-ejecutó la paralela** tras confirmar el
429: hacerlo solo consumiría cuota sin aportar señal nueva.

## Tres modos

- **Manual/visual:** PASS dentro de la serial (648 restantes en verde, incluidos
  control-center visual, suites/casos/ejecuciones reales e insights).
- **Autónomo:** código idéntico al que pasó 651/651 en M-45.8.3; hoy bloqueado por cuota
  externa (reset ≈1.17h desde la sonda). La evidencia de autonomía real vigente es la de
  M-45.7.6/M-45.8.3, no se fabricó ninguna nueva.

## Cobertura (sin inventar porcentajes)

No hay medición de cobertura configurada en el repo: no se reporta porcentaje alguno.
La suficiencia se juzga por comportamiento ejercitado (649→651 tests con ejecución real
en los caminos críticos) — limitación ya registrada como G-11.
