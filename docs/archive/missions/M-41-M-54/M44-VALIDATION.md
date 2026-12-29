# M-44 — Validation

**QANTERA** · 2026-12-10 · Estado: **PARTIAL** por bloqueo externo de cuota LLM (ver abajo)

## Pruebas especificas (`automation/tests/m44-studio.spec.ts`, 4/4 PASS)

| # | Alcance | Evidencia |
|---|---|---|
| 1 | API Studio completo sobre stores reales: plan (duplicado 409, suite inexistente 404), plantilla+aplicar, dataset+preview sintetica (`user1@example.com`, `10.00`) y campo invalido 400, `depends_on` valido + ciclo 409 + inexistente 404, duplicados Jaccard ≥0.7, negativos con borde numerico (100), comentario tester OK / viewer 403, ejecucion visual real (demo local) → defecto en triage (ejecucion verificada; bogus 404) y **conocimiento aprendido** (`m44-visual-execution` en knowledge) | HTTP real + runner real |
| 2 | Requisitos M-10 sobre proyecto dinamico: crear historia (duplicada 409), cobertura con brecha → vincular caso → sin brecha, vinculo invalido 404, `from-stories` genera+omite = 2 criterios con artefactos M-28 GENERATED | API real |
| 3 | UI Chromium Studio: plan con checks de suite, requisito creado+vinculado, plantilla guardada+aplicada, dataset+preview visible, comentarios en Suites y casos, sugerir negativos → borrador creado | Chromium real; capturas 01–05 |
| 4 | Inteligencia: recomendaciones (qa-lead coordinador, test-designer incluido, todo agente recomendado existe en el registro real y tiene matches declarados) y consistencia con CLI falso (salidas controladas `blocked:true/false` + salida corta) → flags `CONTRADICTORY_BLOCK` y `NO_EVIDENCE` | API real + runtime falso local |

## Suites completas

| Corrida | Resultado |
|---|---|
| Serial | **611 pass, 1 fail, 1 did-not-run** (613) |
| Paralela | **607 pass, 3 fail, 3 did-not-run** (613) |

### Bloqueo externo (causa raiz verificada, no flake de producto)

Los unicos fallos son tests que ejecutan agentes LLM reales via OpenCode CLI:
`m42.4` test 3 (autonomo UI), `m41.2-autonomous-real` y `m41-control-center` test 2 (manual real).
Diagnostico directo del CLI en este entorno:

```
{"type":"error","error":{"type":"provider.free-limit","message":"Free usage limit reached...","status":429, "retryAfterMs": ~68.000.000}}
```

- La **cuota gratuita de modelos OpenCode esta agotada** en todas sus variantes
  (probado: nemotron/muse-ember/big-pickle → mismo 429; reset ≈19h).
- El proveedor DeepSeek guardado en `opencode auth` responde **401 clave invalida**.
- Sin proveedor utilizable no hay ejecucion autonoma real posible hoy: las tareas
  qa-lead mueren en ~4s con exit 1 y la mision queda `BLOCKED`.
- Clasificacion: **infraestructura/entorno externo**, no producto M-44 ni regresion
  (las mismas pruebas pasaron aisladas y en suites completas de M-42.4/M-43 horas antes,
  hasta agotar la cuota diaria gratuita).
- Al resetear la cuota (o conectar un proveedor valido y rotar claves), basta repetir
  `m41.2-autonomous-real`, `m41-control-center` test 2 y `m42.4` test 3 + suites para cerrar.

Durante el desarrollo (corregidos en tests, no en producto):
- `assigned_to`/`depends_on` no mapeados en el handler de casos → agregado al handler.
- Comentario/defecto devolvian 200: `defaultStatus: 201` en rutas de creacion.
- Selectores UI ambiguos (`Guardar plan` vs `Guardar plantilla`): `exact: true`.
- Cobertura/generacion sobre proyecto dinamico con tokens sin scope: aislamiento correcto;
  el test paso a admin (el 403 era el comportamiento esperado).

## Capturas (`automation/.artifacts/m44/screens/`, Chromium real, 2026-12-10, 1280px fullPage)

| Archivo | Dimensiones | Escenario |
|---|---|---|
| `01-studio.png` | 1280×4066 | Studio vacio inicial |
| `02-plan-created.png` | 1280×4066 | Plan creado |
| `03-requirements-coverage.png` | 1280×4063 | Requisito vinculado |
| `04-dataset-preview.png` | 1280×4049 | Dataset + preview sintetica |
| `05-case-comments.png` | 1280×3895 | Comentarios en un caso |

### Recuperacion M-44.1 (2026-12-14)

Sonda inicial de disponibilidad (una llamada qa-lead, sin reintentos): **PASS en 15.1s**
con JSON valido — la cuota gratuita estaba recuperada (el reset estimado el 2026-12-10
ya habia ocurrido). DeepSeek guardado seguia presente en `opencode auth list` (no usado;
su clave era invalida el 2026-12-10) y no se cambio ningun proveedor ni credencial.

Pruebas autonomas bloqueadas, aisladas (comandos reales, sin mocks):

| Prueba | Comando (resumen) | Resultado | Duracion |
|---|---|---|---|
| `m41.2-autonomous-real` | `npx playwright test automation/tests/m41.2-autonomous-real.spec.ts --workers=1` | **PASS** | 74s |
| `m41-control-center` test 2 | `... --grep "2\."` | **PASS** | 9.4s |
| `m42.4` test 3 (autonomo UI) | `... --grep "3\."` | **PASS** | 90s |

Proveedor/modelos reales: modelos declarados en `.opencode/agents` via OpenCode CLI
(ej. `opencode/nemotron-3.5-super-vl-free` para qa-lead). Sin sustitutos.

Revalidacion M-44: tests especificos **5/5 PASS**; typecheck y builds
runner/pipeline/API/Dashboard **PASS**.

| Suite | Resultado |
|---|---|
| Serial completa (614 tests) | **614/614 PASS** (12.4m), sin did-not-run |
| Paralela intento 1 | 611 pass, **2 fail** (`m41.2`, `m42.4` t3), 1 did-not-run |
| Paralela intento 2 | 611 pass, **2 fail** (los mismos), 1 did-not-run |

Causa raiz de los fails paralelos (evidencia en artefactos de ambos intentos):
`Timeout de tarea: 150065ms > 120000ms`, clasificacion `TEST_INFRASTRUCTURE` del propio
M-26; la mision queda `BLOCKED` con qa-lead `FAILED` tras 2 intentos y dependencias
`BLOCKED`. No es 429 en esta fase: es **latencia extrema del proveedor bajo carga
paralela + consumo acumulado del dia**. Sonda posterior de una sola llamada qa-lead:
**330s** para una respuesta de una frase (vs 15.1s al inicio de la jornada), es decir,
estrangulamiento del free-tier tras las corridas intensivas. Por la Fase 1.5 de M-44.1
(no insistir consumiendo cuota) no se hicieron mas reintentos LLM.

Conclusion M-44.1: recuperacion de cuota **demostrada**, autonomos aislados **PASS**,
serial completa **PASS limpia**; la paralela sigue bloqueada por latencia externa del
proveedor. Se mantiene **`PARTIAL`** (criterio de cierre exige paralela sin fallos
pendientes). Al recuperarse la latencia normal del proveedor, repetir las dos pruebas
autonomas en paralela (o la suite paralela) cierra el modulo sin cambios de codigo.

## Cobertura por fase

- A Studio: planes/requisitos/plantillas/datasets/defectos/actividad ✔ (tests 1–3); dependencias caso→caso visibles en tabla ✔; navegacion requisito→caso→ejecucion via Studio+Ejecuciones ✔.
- B Inteligencia: recomendaciones declaradas ✔ (test 4), consistencia ✔ (test 4), consumo/duracion ya en M-29/Agentes (sin cambios); **flujo autonomo real no revalidable hoy por cuota** (bloqueo arriba).
- C Generacion: historias/AC ✔ (test 2), OpenAPI ✔ (test 5), redundantes ✔, negativos ✔, datos ✔ preview, revision pre-ejecucion = borradores INACTIVE + validacion M-28 existente.
- D Knowledge: aprendizaje desde ejecuciones ✔ (test 1), por proyecto (stores existentes), verificado vs hipotesis por `status` (CONFIRMED/INFERRED/PENDING_VALIDATION) en la vista Memoria existente.
- E Equipos: asignacion+filtro «mis casos» ✔ (UI), comentarios ✔ (tests 1 y 3), defectos con triage ✔, notificaciones/actividad reutilizadas (M-35/M-29) ✔, vistas personales = filtro por subject en memoria de sesion ✔.

OpenAPI: test 5 dedicado PASS (3 operaciones -> casos INACTIVE tipo API con pasos
Request/Assert status; openapi invalido 400; viewer 403). Las suites completas de
arriba se corrieron con 613 tests (antes de agregar el test 5); el inventario actual
es 614 con el test 5 en PASS aislado.
