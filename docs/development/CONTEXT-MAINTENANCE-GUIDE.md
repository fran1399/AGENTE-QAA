# CONTEXT MAINTENANCE GUIDE

**Cómo mantener el contexto del proyecto sin perder trazabilidad** · 2026-12-16

## Principios

1. **Los informes de misión son inmutables.** Un `*-FINAL-REPORT.md` nunca se reescribe: si un
   resultado cambia, se agrega una nota fechada o un documento nuevo que lo referencia.
2. **Estado → maestros, historia → informes.** `ESTADO-REAL-PROYECTO.md` y `ROADMAP-MAESTRO.md`
   son el estado vigente (se actualizan); `docs/M*-FINAL-REPORT.md` es historia (no se toca).
3. **Un dato, un dueño.** Si un dato aparece en dos archivos, uno es autoridad y el otro enlaza.
4. **Lo no verificado se escribe como no verificado.** Nunca rellenar con suposiciones.

## Matriz de fuentes de verdad

| Tipo de información | Autoridad | Secundarios |
|---|---|---|
| Estado actual por módulo | `ESTADO-REAL-PROYECTO.md` | `docs/development/PROJECT-CONTINUITY.md` (resumen) |
| Roadmap y próximos pasos | `ROADMAP-MAESTRO.md` | `docs/archive/missions/M-41-M-54/M4582-RELEASE-PLAN.md` |
| Resumen público / producto | `README.md` | `docs/development/PROJECT-CONTINUITY.md` |
| Inventario de agentes | `.opencode/agents/*.md` | `docs/reference/AGENT-CATALOG.md` |
| Inventario de skills | `.opencode/skills/*/SKILL.md` | `docs/reference/SKILL-CATALOG.md` |
| Contratos QA Core | `qa/schema/*.json` + `qa/tools/validate_contracts.py` | `docs/reference/AGENT-CONTRACTS.md`, `docs/development/CONTRACTS-VALIDATION.md` |
| Rutas/contrato API | `automation/api/api-server.ts` | `docs/reference/API-M31.md` |
| Controles de seguridad | `docs/archive/missions/M-41-M-54/M4576-SECURITY-TRACEABILITY.md` | `docs/archive/missions/M-41-M-54/M43-SECURITY.md`, `docs/archive/missions/M-41-M-54/M4581-RELEASE-CANDIDATE-AUDIT.md` |
| Brechas y prioridades | `docs/archive/missions/M-41-M-54/M4582-GAP-ANALYSIS.md` | `docs/archive/missions/M-41-M-54/M4582-FINAL-REPORT.md` |
| Dependencias externas | `docs/archive/missions/M-41-M-54/M4582-EXTERNAL-DEPENDENCIES.md` | `docs/archive/missions/M-41-M-54/M43-INTEGRATIONS.md` |
| Comandos disponibles | `package.json` (`scripts`) | `docs/archive/missions/M-41-M-54/M45-BASELINE.md` |
| Configuración del entorno | `opencode.json`, `AGENTS.md`, `.gitignore` | `docs/archive/missions/M-41-M-54/M45-BASELINE.md` |
| Historial de misiones | `docs/M*-FINAL-REPORT.md` | `CHANGELOG.md` |

Regla de desempate: **el código/prueba manda sobre el documento**; si difieren, se corrige el documento y se registra la contradicción en el informe de la misión.

## Rutina al cerrar una misión

1. Escribir el informe final de la misión (`docs/M<ID>-FINAL-REPORT.md`) con estado y evidencia.
2. Añadir una línea al final de la sección correspondiente de `ESTADO-REAL-PROYECTO.md` (fecha + estado + evidencia).
3. Actualizar `ROADMAP-MAESTRO.md` solo si cambió una prioridad o estado de misión.
4. Si cambió una decisión estructural, actualizar `docs/development/PROJECT-CONTINUITY.md` (tabla B o D).
5. Actualizar `docs/development/AGENT-QUICK-CONTEXT.md` solo si cambia el "estado real", la misión siguiente o una fuente de verdad.
6. No duplicar el informe dentro de los maestros: referenciar su ruta.

## Compactación de contexto de sesión

- El proyecto no depende de la memoria de la conversación: `docs/development/PROJECT-CONTINUITY.md` +
  `docs/development/AGENT-QUICK-CONTEXT.md` contienen lo necesario para retomar.
- OpenCode dispone de mecanismos nativos de compactación/resumen de sesión (compactación
  automática al acercarse al límite y resumen de sesión). **Los nombres exactos de comandos
  varían por versión**: verificarlos con `opencode --help` en la instalación en uso antes de
  usarlos (no se inventan comandos aquí).
- Antes de compactar una sesión larga: asegurar que la misión en curso tenga su informe y
  la línea de estado maestros escritos; lo compactado recomendado es el diálogo, no los
  documentos.

## Qué NO compactar (preservar siempre)

- Informes de misión y matrices de evidencia (`M*-FINAL-REPORT`, traceability, audit).
- Decisiones inmutables (sección D de `PROJECT-CONTINUITY.md`).
- Clasificaciones de fallos y estados `NOT VERIFIED` (no se limpian ni se redondean a PASS).
- Informes históricos de raíz (`docs/archive/missions/<rango>/M*_FINAL_REPORT.md`) y `CHANGELOG.md`.

## Qué se puede resumir

- Narrativa repetida de estado por módulo en los maestros (mantener 1 línea por misión).
- Listados de inventario en README/AGENTS cuando existe una fuente real (referenciar).
- Detalle de fases dentro de un mismo informe (mantener tablas de resultados, resumir prosa).

## Documentos redundantes identificados (sin borrar)

- Finales de módulo duplicados entre raíz y `docs/` (p. ej. `docs/archive/missions/M-21-M-30/M29_FINAL_REPORT.md` vs `docs/`).
- `README.md` y `automation/README.md` solapan secciones de comandos/estructura.
- `ESTADO-REAL-PROYECTO.md` y `ROADMAP-MAESTRO.md` acumulan narrativa de estado común por misión.
Recomendación: conservarlos, pero que todo documento nuevo enlace a la autoridad en vez de repetirla.
