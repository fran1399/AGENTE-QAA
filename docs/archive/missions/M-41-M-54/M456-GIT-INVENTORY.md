# M-45.6 — Inventario Git (Fase A)

**Fecha:** 2026-12-15 · **HEAD:** `5a61b01 feat(runner): add optional JUnit XML export` · Rama: `main`
**Remoto:** `origin https://github.com/fran1399/AGENTE-QAA.git` (fetch/push configurados; **sin publicar** en M-45.6)
**Hooks:** 14 samples en `.git/hooks`, **ningun hook activo**.

## Totales al inicio de M-45.6

| Conjunto | Cantidad |
|---|---|
| Archivos trackeados (HEAD) | 168 |
| Modificados sin stage (`git diff --name-only`) | 34 |
| Sin stage (`git diff --cached`) | 0 |
| Untracked expandidos (`git ls-files --others --exclude-standard`) | 387 (tras ignorar `automation/generated/` y `automation/.projects/`) |
| Entradas `git status --porcelain` (directorios colapsados) | 296 |
| Union de trabajo (untracked + modificados) | ~421 archivos, ~5 MB sin generados masivos |

Antes de las reglas de ignore de M-45/M-45.6 el untracked expandido era **1368**:
981 eran `automation/generated/` (specs M-28 regenerables; **0 trackeados** historicamente).

## Clasificacion por categoria (union de trabajo, script de inventario)

| Categoria | Archivos |
|---|---|
| Documentacion | 157 |
| Codigo funcional | 156 |
| Tests | 56 |
| Configuracion | 52 |
| Generado (excluido tras ignore) | 981 → 0 en baseline |

## Correspondencia por hito (conteos del script de inventario)

| Hito | Archivos (codigo+tests+docs, aprox.) |
|---|---|
| M-01 QA Core (`qa/`) | 31 |
| M-03/M-27 runner + specs | 17 + 6 fixtures |
| M-11/M-13 adaptadores | 14 |
| M-17 skill runner | 1 |
| M-20/M-28 automatizaciones | 12 + tests |
| M-12/M-19 memoria | 9 |
| M-21 trazabilidad | 2 |
| M-22 seleccion / M-23 metricas / M-24 diagnostico | 2 c/u |
| M-26 orquestacion | 9 + 3 tests |
| M-29 observabilidad (+ M-45 eventos) | 11 + test |
| M-30 pipeline (+ tests) | 11 + 3 |
| M-31 API (+ tests) | 12 + 3 |
| M-32/M-33 dashboard/workspace (+ tests) | 36 + 3 |
| M-34/M-39 seguridad (+ tests) | 5 + tests |
| M-35 calidad / M-36 evaluacion / M-37 auditoria | 1–3 c/u + tests/docs |
| M-38 enterprise (+ docs/tests) | 3 + ~26 docs/tests |
| M-41 runtime agentes (+ tests/docs 41.1/41.2/41.3) | 2 + tests/docs |
| M-42 catalogo/test-mgmt + producto (42.1–42.4) | 7 + tests |
| M-43 docs/tests | 9 + 2 |
| M-44 Studio/inteligencia (+ tests/docs) | 6 docs + 1 test + vistas |
| M-45 consolidacion | baseline, final-report, test, fixes |
| Agentes `.opencode` (16) / Skills (17) | 10 nuevos + 8 modificados / 8 nuevos (de 17) |
| CI/CD (`.github/workflows/ci.yml`) | 1 (modificado) |
| Docs generales / M-40 / M-40.5 / M-38.5 / M-39 | ~90 |

> El mapeo es por ruta (heuristica documentada en el script de inventario de la sesion);
> los directorios de codigo contienen trabajo de varios hitos mezclado (p. ej.
> `api-services.ts` crecio de M-31 a M-45), por lo que la correspondencia exacta por
> archivo-historico **no es reconstruible** desde el arbol actual (ver COMMIT-PLAN).

## Archivos trackeados modificados (34, `git diff --name-only` al inicio)

`.github/workflows/ci.yml`, `.gitignore`,
`.opencode/agents/{exploratory-qa,qa-lead}.md` (refs de skills M-45),
`.opencode/skills/{exploratory-testing,test-design}/SKILL.md`,
`CHANGELOG.md`, `MANIFEST.json`, `README.md`, `automation/README.md`,
`automation/manifests/SUITE-*.json` (6 manifests),
`automation/runner/{config,junit,report,runner,support}.ts` + `tsconfig.json`,
`automation/scripts/health-check.mjs`,
`docs/{AGENT-CONTRACTS,AUTOMATION-ARCHITECTURE,CONTRACTS-VALIDATION,PLATFORM-ADAPTERS,RUNNER-M03}.md`,
`package.json`, `tsconfig.json`,
`qa/schema/{execution-report.schema,index}.json`,
`qa/tools/{validate_contracts.py,test_validate_contracts.py}`.

## Excluidos de la baseline (ignorados, no se incorporan)

`node_modules/`, `automation/.dist/`, `.artifacts/`, `.runs/`, `.pipeline/`, `.api/`,
`.security/`, `.observability/`, `.projects/` (M-45), `automation/generated/` (M-45.6),
`.env*` (salvo `.env.example`), `qa/runs/`, logs del SO. La copia limpia de M-45.6
(555 archivos = 168 trackeados + 387 untracked no ignorados) excluyo todo esto y aun asi
instalo, compilo y paso tests (ver M456-REPRODUCIBILITY).

## Riesgos de inventario

- **Historial aplastado**: todo M-04→M-45 vive en working tree; cualquier `checkout`
  destructivo perderia trabajo (prohibido en este modulo).
- **CRLF warnings** en 6 archivos (autocrlf futuro: considerar `.gitattributes`).
- `_full_suite_serial.json` en raiz: artefacto de corrida; clasificado generado,
  candidato a ignorar/eliminar solo con autorizacion (no tocado aqui).
