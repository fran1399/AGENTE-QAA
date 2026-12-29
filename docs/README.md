# Documentación de QANTERA

Punto de entrada a la documentación del producto. **QANTERA** es la marca comercial; `AGENTE-QAA` es el identificador técnico del repositorio.

Si buscás el estado real del proyecto, empezá por `../ESTADO-REAL-PROYECTO.md` y `../ROADMAP-MAESTRO.md`.

## Estructura

```
docs/
├── README.md                  este índice
├── assets/                    imágenes y diagramas SVG (identidad grafito/amarillo)
├── getting-started/           uso básico del sistema
│   ├── USER-INTERFACE.md      interfaz Welcome/HELP
│   └── REPORT-MODES.md        modos de reporte FAST / DETAIL
├── architecture/              cómo está construido el sistema
│   ├── AUTOMATION-ARCHITECTURE.md
│   ├── ARQUITECTURA-AGENTES-SKILLS.md
│   ├── AGENT-COLLABORATION.md
│   ├── AUTO-HEALING.md
│   ├── OBSERVABILITY-M29.md
│   ├── PIPELINE-M30.md
│   ├── PLATFORM-ADAPTERS.md
│   ├── PLATFORM-ADAPTERS-PREP.md
│   ├── PROJECT-CONTEXT-M10.md
│   └── RUNNER-M03.md
├── reference/                 catálogos, matrices y referencias
│   ├── AGENT-CATALOG.md       16 agentes
│   ├── SKILL-CATALOG.md       17 skills
│   ├── AGENT-SKILL-MATRIX.md  matriz agente → skill → herramientas
│   ├── AGENT-CONTRACTS.md
│   ├── API-M31.md
│   ├── DASHBOARD-M32.md
│   ├── WORKSPACE-M33.md
│   ├── PRE-FLIGHT-CAPABILITIES.md
│   ├── DATA-VERIFICATION.md
│   ├── BROWSER-MATRIX-M07.md
│   ├── VISUAL-REGRESSION-M08.md
│   ├── ACCESSIBILITY-M09.md
│   └── SPECIALIZED-SKILLS-M11.md
├── development/               trabajo sobre el proyecto
│   ├── AGENT-QUICK-CONTEXT.md
│   ├── PROJECT-CONTINUITY.md
│   ├── CONTEXT-MAINTENANCE-GUIDE.md
│   ├── CONTRACTS-VALIDATION.md
│   ├── VALIDATION-POLICY.md
│   ├── M55-REORGANIZATION-REPORT.md
│   ├── M55-AGENT-ADMINISTRATION.md
│   ├── M55-UX-REDESIGN.md
│   ├── M56-UX-REDESIGN.md
│   ├── M57-FINAL-POLISH.md
│   ├── M58-FUNCTIONAL-CLOSURE.md
│   └── M59-FINAL-REPORT.md
├── integrations/              sistemas externos
│   ├── JIRA-MCP.md
│   ├── JIRA-XRAY-INTEGRATION.md
│   └── MCP.md
├── security/                  seguridad y administración
│   └── ADMIN-SECURITY-M34.md
└── archive/                   material histórico (no actualizar)
    ├── audits/                auditorías del sistema
    └── missions/              informes de misión M-01 a M-54 por rango (M-55+ viven en development/)
        └── index.md           índice de cada informe archivado y enlaces a misiones recientes
```

## Dónde encontrar cada cosa

| Necesitás… | Ir a… |
|---|---|
| Presentación del producto | `../README.md` |
| Notas de release v1.0.0 y versión | `../RELEASE_NOTES.md` · `../VERSION` · `../CHANGELOG.md` |
| Variables de entorno de ejemplo | `../.env.example` |
| Estado real, capacidades y decisiones | `../ESTADO-REAL-PROYECTO.md` |
| Plan, etapas completadas y backlog post-1.0 | `../ROADMAP-MAESTRO.md` |
| Último cierre funcional y cierre de release | `development/M58-FUNCTIONAL-CLOSURE.md` · `development/M59-FINAL-REPORT.md` |
| Retomar el trabajo sin la conversación | `development/PROJECT-CONTINUITY.md` |
| Resumen operativo de 1 página | `development/AGENT-QUICK-CONTEXT.md` |
| Catálogo de agentes y subagentes | `reference/AGENT-CATALOG.md` |
| Catálogo de skills | `reference/SKILL-CATALOG.md` |
| Qué skill usa cada agente | `reference/AGENT-SKILL-MATRIX.md` |
| Cómo se coordinan los agentes | `architecture/AGENT-COLLABORATION.md` |
| Historial de una misión concreta | `archive/missions/index.md` |
| Cambios del proyecto | `../CHANGELOG.md` |

## Política de archivos temporales y artefactos

Los directorios de ejecución **no se versionan** (ver `../.gitignore`):

- `automation/.artifacts/`, `automation/generated/`, `automation/.runs/`, `automation/.pipeline/`, `automation/.api/`, `automation/.dist/` y `qa/runs/` son salidas reproducibles.
- `automation/.projects/` y `.projects/` guardan datos de proyecto en runtime: se preservan localmente, nunca se publican.
- `automation/.security/` y `automation/.observability/` contienen estado local (solo credenciales hasheadas): nunca se versionan.
- Evidencias que deben conservarse van a `qa/evidence/`; informes finales históricos (M-01 a M-54), a `docs/archive/missions/`; los recientes (M-55+), a `docs/development/`.

## Política de conservación y versionado

- La documentación histórica **no se borra ni se reescribe**: se archiva en `archive/` con su contenido original.
- Cada movimiento de archivo se hace con `git mv` para preservar el historial.
- Al mover un documento se actualizan todas las referencias (enlaces Markdown y menciones de ruta) en el repositorio.
- Los documentos vivos se actualizan en su carpeta temática; el archivo no se toca.

## Agregar documentación nueva

1. Si es guía de uso → `getting-started/`; si describe el sistema → `architecture/`; si es catálogo o referencia → `reference/`; si es para quien mantiene el proyecto → `development/`.
2. Informes de misión: los históricos (M-01 a M-54) en `archive/missions/<rango>/` con su entrada en `archive/missions/index.md`; los recientes (M-55+) en `development/` y referenciados desde `archive/missions/index.md`.
3. Enlazá con rutas relativas y verificá que resuelvan (los enlaces se validan en cada misión).
