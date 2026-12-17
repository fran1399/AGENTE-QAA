# M-45.7.1 — Validación del sandbox

**Fecha:** 2026-12-15 · **Estado: PARTIAL** (implementación completa; aislamiento en contenedor real **NOT VERIFIED** por ausencia de daemon en el entorno)

## Pruebas nuevas (`automation/tests/m4571-sandbox.spec.ts`, 6/6 PASS)

| # | Prueba | Qué demuestra |
|---|---|---|
| 1 | `buildDockerRunArgs` + `resolveSandboxPolicy` | `--network none`, `--cpus 2`, `--memory`, `--pids-limit`, `--read-only` + tmpfs, `--user 65534:65534`, montajes `:ro` para repo y sin socket Docker ni `--privileged` |
| 2 | Fail-closed sin daemon | Con binario inexistente, la tarea termina `FAILED` con evento `sandbox_blocked`, error `Fail-closed…` y **el marcador de ejecución no existe** (nada corrió fuera) |
| 3 | Cableado con docker falso | `AgentRuntimeService` ejecuta vía `docker run …` (argv registrado): tarea `COMPLETED`, argv con límites/red/imagen/comando correctos, evento `sandbox_prepared` con “aislado”. **No** demuestra aislamiento real (binario falso) |
| 4 | Cancelación Docker | Con contenedor “durmiendo”, `cancel()` emite `docker rm -f qantera-<taskId>` y la tarea queda `CANCELLED` |
| 5 | Modo local por defecto | `sandbox_prepared` declara **NO aislado**, TMP por tarea dentro de `task-temps/` y limpieza posterior (comportamiento histórico intacto) |
| 6 | Recuperación tras reinicio | Al reabrir el runtime, una tarea `RUNNING` huérfana se marca `FAILED` (“interrumpido”) |

Comando: `npx playwright test automation/tests/m4571-sandbox.spec.ts --workers=1` → **6 passed (2.3s)**.
Nota honesta: los tests 3–4 usan un **binario docker falso local** solo como arnés de
invocación (registra argv y simula proceso), explícitamente **no** como evidencia de
aislamiento. El test 2 sí es evidencia real de fail-closed sin daemon.

## Regresión dirigida (componentes tocados)

| Suite | Resultado |
|---|---|
| `m43-runtime-isolation` + `m41.3-executor-integration` + `m45-consolidation` | **11/11 PASS** |

## Regresión completa

| Corrida | Resultado |
|---|---|
| Typecheck + builds runner/pipeline/API/Dashboard | **PASS** |
| Serial completa (626 tests) | **626/626 PASS** (11.3m) |
| Paralela completa | **626/626 PASS** (5.3m) |

Sin fallos en ninguna corrida; sin cambios de workers/timeouts/expectativas para
conseguirlas. Un único fallo de test propio durante el desarrollo (slice de args en el
test 1) corregido en el test, no en producto.

## Tres modos (dentro de las suites)

Manual, visual y autónomo PASS en ambas corridas completas con el proveedor **local**
por defecto (comportamiento histórico). El modo Docker no pudo ejercitarse por ausencia
de daemon: queda `NOT VERIFIED` (ver informe final).

## Entorno de verificación

- Host: Windows 11, Node v24.21.0, sin Docker/Podman/WSL (verificado por CLI).
- Proveedor LLM: sin cambios ni consumo adicional para esta validación más allá de la
  regresión estándar (los tests autónomos incluidos en las suites pasaron dentro de ellas).
