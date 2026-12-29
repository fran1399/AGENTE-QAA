# Integración Jira/Xray (M-11)

| Campo | Valor |
| --- | --- |
| Fecha | 2026-12-01 |
| Estado | **IMPLEMENTADO (Fase 1: Solo Consulta)** |
| Archivos | `automation/runner/adapters/jira-xray.ts`, `automation/runner/skills/jira-xray.ts` |
| Schema | `qa/schema/jira-integration.schema.json` |

## 1. Propósito

Conectar AGENTE-QAA con Jira/Xray para consultar proyectos e incidencias, y vincular resultados QA con incidencias existentes.

## 2. Arquitectura

La integración sigue la separación de responsabilidades de M-11:

```
QA Lead / Test Executor
        ↓
JiraXraySkill (define capacidades, valida parámetros)
        ↓
JiraXrayAdapter (implementa conexión técnica con Jira)
        ↓
Servidor MCP de Jira o API HTTP directa
```

## 3. Operaciones Soportadas

### Fase 1: Solo Consulta (Read-Only)

| Operación | ID | Aprobación Humana |
|-----------|----|-------------------|
| Leer proyectos | `read_projects` | No |
| Leer incidencias | `read_issues` | No |
| Leer estados | `read_statuses` | No |
| Leer campos | `read_fields` | No |

### Fase 2: Escritura (Requiere Aprobación Humana)

| Operación | ID | Aprobación Humana |
|-----------|----|-------------------|
| Crear incidencia | `create_issue` | Sí |
| Actualizar incidencia | `update_issue` | Sí |
| Transicionar incidencia | `transition_issue` | Sí |
| Agregar comentario | `add_comment` | Sí |
| Adjuntar evidencia | `add_attachment` | Sí |

## 4. Uso

```bash
# Ejecutar con integración Jira habilitada en el proyecto
node automation/.dist/runner/runner.js --suite <id> --project PROJ-001

# La skill Jira/Xray está disponible para los agentes
# mediante la capacidad jira-xray.read-issues, etc.
```

## 5. Configuración

La configuración de Jira se almacena en el contexto del proyecto (`integrations` array):

```json
{
  "integration_id": "JIRA-001",
  "name": "Jira Production",
  "type": "jira",
  "enabled": true,
  "read_only": true,
  "config": {
    "server_url": "https://jira.empresa.com",
    "project_key": "QAA"
  }
}
```

## 6. Vinculación Test Case → Incidencia

La skill `JiraXraySkill` proporciona el método `linkTestCaseToIssue()` para establecer mapeo entre un Test Case de AGENTE-QAA y una incidencia Jira/Xray:

```typescript
await skill.linkTestCaseToIssue(
  projectContext,
  'TC-DEMO-WEB-1',
  'QAA-123',
  'XRAY-TEST-456',
  'links_to'
);
```

## 7. Limitaciones

- Fase 1: Solo operaciones de consulta. Las operaciones de escritura están definidas pero bloqueadas en modo read_only.
- No hay credenciales almacenadas en el repositorio.
- Requiere configuración de servidor MCP o variables de entorno para conexión real.
- No hay sincronización automática bidireccional.
