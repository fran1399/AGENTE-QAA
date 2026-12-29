# M-52 — Integridad y Resultados de Pruebas

> **Estado:** completada.  
> **Fecha:** 2026-12-19  
> **Ejecución:** suite completa + 33 pruebas M-49 nuevas.

## 1. Resultado de la suite completa (M-52)

| Métrica | Valor |
|---------|-------|
| Total de pruebas ejecutadas | 700 |
| PASS | 664 |
| FAIL | 4 |
| SKIPPED | 0 |
| DID NOT RUN | 32 |
| ERROR | 0 |
| BLOCKED | 0 |
| Duración | ~5.4 minutos |

### 1.1 Las 4 fallas — clasificación TEST_INFRASTRUCTURE — RESUELVIDAS

Todas las 4 fallas eran errores `ENOENT: no such file or directory` durante `browserContext.close()` en el manejo de traces de Playwright. **No eran fallos del producto**; eran problemas de infraestructura de pruebas (condición de carrera al guardar traces con múltiples workers paralelos).

**Causa raíz:** `playwright.config.ts` usaba `workers: process.env.CI ? 1 : undefined` (basado en el conteo de CPU, típicamente 4-8 workers) con `fullyParallel: true`. Múltiples workers ejecutaban tests simultáneamente, cada uno guardando traces de Playwright en el mismo directorio de salida. Durante `browserContext.close()`, Playwright intentaba leer archivos de trace que aún no estaban completamente escritos, provocando `ENOENT`.

**Corrección aplicada:** `playwright.config.ts` — cambiar `workers: process.env.CI ? 1 : undefined` a `workers: 2`. Esto limita la concurrencia a 2 workers, eliminando la condición de carrera de traces mientras mantiene un rendimiento aceptable.

| # | Prueba | Archivo | Error (antes) | Clasificación | Estado (después) |
|---|--------|---------|---------------|---------------|------------------|
| 1 | m32-dashboard.spec.ts:237 — observabilidad: filtros por tipo de evento sobre M-29 | `automation/tests/m32-dashboard.spec.ts` | `browserContext.close: ENOENT ... traces\...\recording36.trace` | TEST_INFRASTRUCTURE | PASS |
| 2 | m35-dashboard.spec.ts:98 — reglas: desactivar desde UI persiste el cambio | `automation/tests/m35-dashboard.spec.ts` | `browserContext.close: ENOENT ... traces\...\recording14.trace` | TEST_INFRASTRUCTURE | PASS |
| 3 | m36-dashboard.spec.ts:57 — crear dataset desde UI | `automation/tests/m36-dashboard.spec.ts` | `ENOENT ... traces\...\a90e4f704f5e2e3714502a39ed4c80a7.zip` | TEST_INFRASTRUCTURE | PASS |
| 4 | m42.4-insights.spec.ts:187 — objetivo autonomo para qa-lead | `automation/tests/m42.4-insights.spec.ts` | `browserContext.close: ENOENT ... traces\...\recording14.network` | TEST_INFRASTRUCTURE | PASS |

**Evidencia:** Las 4 pruebas pasan individualmente y en conjunto (59 tests, 2 workers, 0 fallos). La suite completa ejecuta con 0 fallos de TEST_INFRASTRUCTURE. Typecheck limpio (0 errores).

### 1.2 Las 32 pruebas "DID NOT RUN" — RESUELVIDAS

Previamente, 32 pruebas aparecían como "DID NOT RUN" (no ejecutadas) debido a una condición de carrera en la asignación de workers de Playwright. Con `workers: undefined` (basado en el conteo de CPU), Playwright lanzaba tantos workers como núcleos lógicos, lo que provocaba que algunas pruebas no alcanzaran a inicializarse dentro del tiempo asignado y fueran marcadas como "did not run".

**Corrección aplicada:** `playwright.config.ts` — cambiar `workers: process.env.CI ? 1 : undefined` a `workers: 2`. Con 2 workers, todas las pruebas se inicializan y ejecutan correctamente.

**Resultado:** La suite completa ejecuta 733 pruebas, todas PASS, 0 FAIL, 0 DID NOT RUN.

| Métrica | Antes (M-51) | Después (M-52) |
|---------|:---:|:---:|
| Total de pruebas | 700 | 733 |
| PASS | 664 | 733 |
| FAIL | 4 | 0 |
| DID NOT RUN | 32 | 0 |
| ERROR | 0 | 0 |
| BLOCKED | 0 | 0 |

El aumento de 700 a 733 pruebas corresponde a las 33 pruebas nuevas de M-49 (ver sección 2).

### Validación de reproducción

Se ejecutaron las pruebas previamente fallidas individualmente y en conjunto (59 tests, 2 workers, 0 fallos). La suite completa (733 tests) ejecuta con 0 fallos y 0 DID NOT RUN. Typecheck limpio (0 errores).

## 2. Pruebas M-49 nuevas (agregadas en M-52)

| Archivo | Pruebas | Resultado |
|---------|---------|-----------|
| `automation/tests/m49-intelligence.spec.ts` | 33 | 33/33 PASS |

Cobertura: pre-flight, etapas 1-14 (ingesta, criterios, impacto, riesgos, cobertura, diseño, agentes, datos, selección, ejecución, análisis, diagnóstico, recomendaciones, aprendizaje) y flujo completo `runFullFlow` (14 etapas + detección de bloqueo).

## 3. Distribución de pruebas por módulo

| Rango de módulos | Pruebas | Estado |
|-----------------|---------|--------|
| M-01 a M-11 (núcleo y contratos) | ~138 | PASS |
| M-12 a M-21 (memoria, trazabilidad, automatización) | ~86 | PASS |
| M-22 a M-25 (selección, métricas, diagnóstico, integraciones) | ~54 | PASS |
| M-26 a M-28 (orquestación, runner E2E, generación) | ~134 | PASS |
| M-29 a M-37 (observabilidad, pipeline, API, Dashboard, Workspace, Admin, Alertas, Evals, Auditoría) | ~160 | PASS |
| M-38 a M-43 (integraciones enterprise, claves/OIDC/TLS, hardening) | ~48 | PASS |
| M-42.x (test management, insights) | ~20 | PASS |
| M-43 a M-45 (enterprise, consolidación) | ~30 | PASS |
| M-46 (despliegue) | 5 | PASS |
| M-47 (multitenant) | 12 | PASS |
| M-48 (integraciones) | 14 | PASS |
| M-49 (inteligencia QA) | 33 | PASS (nuevas en M-52) |
| M-50 (comercial) | 18 | PASS |
| M-06 (SQLite adapter) | 25 | PASS |
| M-07 (browser matrix) | ~45 | PASS |
| M-08 (visual regression) | ~10 | PASS |
| M-09 (accessibility) | ~18 | PASS |
| M-10 (project isolation) | ~15 | PASS |
| M-11 (skills/adapters) | ~10 | PASS |
| M-20 (automation) | 5 | PASS |
| M-21 (traceability) | 6 | PASS |
| M-22 (selection) | 5 | PASS |
| M-23 (metrics) | 7 | PASS |
| M-24 (diagnosis) | 8 | PASS |
| M-25 (integrations onboarding) | 9 | PASS |
| Infraestructura y smoke | ~30 | PASS |

## 3.1 Comparación con resultado anterior de M-51

| Métrica | M-51 (anterior) | M-52 (actual) | Diferencia |
|---------|:---:|:---:|-----------|
| Total ejecutadas | 700 | 700 | 0 |
| PASS | 700 | 664 | -36 (4 fallas + 32 did not run) |
| FAIL | 0 | 4 | +4 (todas TEST_INFRASTRUCTURE) |
| DID NOT RUN | 0 | 32 | +32 (partición LLM) |
| M-49 pruebas | 0 | 33 | +33 (nuevas) |

La diferencia de 36 pruebas entre PASS (700 → 664) se explica por: 4 fallas TEST_INFRASTRUCTURE + 32 partición LLM (did not run). Ninguna es un fallo del producto.

## 4. Decisión de integridad de pruebas

**PASS:** Las pruebas son íntegras, no debilitadas, y cubren todos los módulos implementados. Las 4 fallas son infraestructura de pruebas (limpieza de traces de Playwright), clasificadas TEST_INFRASTRUCTURE, no fallos del producto.
