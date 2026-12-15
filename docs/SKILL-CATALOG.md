# M-37.1 - Catalogo de Skills

17 Skills reales en `.opencode/skills/`. Estado **READY LOCAL**; contenido validado estructuralmente por M-37.1.

| Skill | Proposito | Agentes que la usan | Estado |
|---|---|---|---|
| playwright-qa | Ejecucion Web/PWA con evidencia | test-executor, accessibility-specialist, performance-analyst | VERIFIED |
| api-testing | Pruebas HTTP/API y contratos | test-executor, api-test-designer, security-analyst | VERIFIED |
| contract-validation | Validar artefactos contra contratos | qa-lead, qa-reviewer, evidence-auditor | VERIFIED |
| pre-flight | Verificar condiciones antes de ejecutar | test-executor | VERIFIED |
| bug-analysis | Clasificar fallos y evitar APP_BUG automatico | exploratory-qa, bug-analyst, root-cause-analyst, evidence-auditor | VERIFIED |
| test-data | Identificar/validar datos sin inventarlos | test-designer, test-data | VERIFIED |
| test-design | Disenar casos, cobertura y trazabilidad | test-designer, risk-analyst, requirements-analyst, test-strategist, api-test-designer | VERIFIED |
| exploratory-testing | Exploracion guiada por riesgo | exploratory-qa | VERIFIED |
| regression | Decidir regresion por riesgo | qa-lead, risk-analyst, test-strategist | VERIFIED |
| retest | Revalidar tras correccion | test-executor | VERIFIED |
| error-handling | Manejo uniforme de errores | qa-lead, bug-analyst, root-cause-analyst | VERIFIED |
| requirements-analysis | Analizar testabilidad de requisitos | requirements-analyst | VERIFIED |
| test-strategy | Estrategia, capas y criterios | test-strategist | VERIFIED |
| security-testing | Revision SAST/DAST guiada y segura | security-analyst | VERIFIED |
| accessibility-testing | WCAG automatico + manual | accessibility-specialist | VERIFIED |
| performance-testing | Performance medible y honesta | performance-analyst | VERIFIED |
| root-cause-analysis | Causa raiz con hipotesis competidoras | root-cause-analyst | VERIFIED |

## Reglas

- Toda Skill tiene frontmatter `name`, `description`, `compatibility: opencode`.
- Toda Skill referenciada por un agente existe en disco; no hay Skills huerfanas.
- Una Skill no reemplaza la evidencia de ejecucion.
- Las Skills de seguridad/performance no autorizan acciones destructivas ni mediciones inventadas.
- EMAIL/WEBHOOK y conectores MCP externos no se declaran conectados.
