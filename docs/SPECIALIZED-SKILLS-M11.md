# Skills Especializadas (M-11)

| Campo | Valor |
| --- | --- |
| Fecha | 2026-12-01 |
| Estado | **IMPLEMENTADO** |
| Archivos | `automation/runner/skill-base.ts`, `automation/runner/adapter-base.ts`, `automation/runner/mcp-base.ts`, `automation/runner/adapters/`, `automation/runner/skills/` |
| Schemas | `qa/schema/skill-definition.schema.json`, `qa/schema/platform-adapter.schema.json`, `qa/schema/jira-integration.schema.json` |

## 1. Propósito

Definir una arquitectura de tres capas para funcionalidades especializadas que extienden AGENTE-QAA sin acoplar el núcleo QA a plataformas externas:

1. **Skills**: Instrucciones y conocimientos especializados que utilizan los agentes.
2. **Adaptadores**: Implementaciones técnicas para conectarse con servicios externos.
3. **MCP**: Herramientas y servidores que permiten interactuar con plataformas externas.

## 2. Separación de Responsabilidades

### Skills (Habilidades)
Una skill define capacidades, requisitos y metadatos. No implementa conexiones técnicas. Ejemplo: `JiraXraySkill` define que se pueden crear incidencias, leer proyectos, etc.

### Adaptadores
Un adaptador implementa la conexión técnica con un servicio externo (Jira/Xray, Figma, base de datos, CloudWatch, GitLab, etc.). No contiene lógica de negocio QA; solo traduce entre el protocolo externo y el modelo de datos de AGENTE-QAA. Ejemplo: `JiraXrayAdapter` se conecta a la API de Jira.

### MCP (Model Context Protocol)
Servidores y herramientas para interactuar con plataformas externas a través de un protocolo estandarizado. Ejemplo: servidor MCP de Jira para consultar proyectos e incidencias.

## 3. Clases Base

| Clase | Archivo | Propósito |
|-------|---------|-----------|
| `SkillBase` | `automation/runner/skill-base.ts` | Clase base para skills especializadas. Define `execute()`, `validate()`, `toDefinition()`. |
| `AdapterBase` | `automation/runner/adapter-base.ts` | Clase base para adaptadores de plataforma. Define `execute()`, `validate()`, `getOperation()`. |
| `MCPBase` | `automation/runner/mcp-base.ts` | Clase base para clientes MCP. Define `callTool()`, `listTools()`. |

## 4. Adaptador Jira/Xray (Fase 1: Solo Consulta)

El adaptador `JiraXrayAdapter` implementa conexión con Jira/Xray en modo de solo consulta:

- **Operaciones de lectura**: `read_projects`, `read_issues`, `read_statuses`, `read_fields`
- **Operaciones de escritura** (requieren aprobación humana): `create_issue`, `update_issue`, `transition_issue`, `add_comment`, `add_attachment`
- **Modo read_only**: En fase 1, todas las operaciones de escritura están bloqueadas.
- **Credenciales**: Nunca se almacenan en el repositorio. Se resuelven desde variables de entorno.

## 5. Skill Jira/Xray

La skill `JiraXraySkill` (`automation/runner/skills/jira-xray.ts`) define las capacidades de integración con Jira/Xray y las ejecuta a través del adaptador:

- Leer proyectos, incidencias, estados y campos de Jira
- Crear, actualizar, transicionar incidencias (requiere aprobación humana)
- Agregar comentarios y adjuntos (requiere aprobación humana)
- Vincular Test Cases de AGENTE-QAA con incidencias Jira/Xray

## 6. Adaptadores de Preparación (M-11 Preparación)

Los siguientes adaptadores están definidos pero sin conexión real implementada:

| Adaptador | Archivo | Plataforma | Estado |
|-----------|---------|------------|--------|
| Figma | `automation/runner/adapters/figma.ts` | Figma | Preparación (definición de contrato) |
| Database | `automation/runner/adapters/database.ts` | Base de datos | Preparación (definición de contrato) |
| CloudWatch | `automation/runner/adapters/cloudwatch.ts` | CloudWatch | Preparación (definición de contrato) |
| GitLab | `automation/runner/adapters/gitlab.ts` | GitLab | Preparación (definición de contrato) |

## 7. Contratos

| Schema | Archivo | Descripción |
|--------|---------|-------------|
| Skill Definition | `qa/schema/skill-definition.schema.json` | Definición de skills especializadas |
| Platform Adapter | `qa/schema/platform-adapter.schema.json` | Contrato base para adaptadores de plataforma |
| Jira Integration | `qa/schema/jira-integration.schema.json` | Configuración de integración con Jira/Xray |

## 8. Reglas de Aprobación Humana

Cualquier operación que modifique información externa (crear, actualizar, eliminar, transición de estado) debe pasar por aprobación humana explícita. En el código, esto se indica con `human_approval_required: true` en la definición de la capacidad o operación, y el parámetro `human_approved: true` debe estar presente en la ejecución.

## 9. Limitaciones

- No hay credenciales almacenadas en el repositorio.
- La integración Jira/Xray en fase 1 es solo consulta.
- Los adaptadores de Figma, DB, CloudWatch y GitLab están en preparación (definición de contrato sin conexión real).
- No hay integración real con servidores MCP externos funcionando (requiere configuración de OAuth).
