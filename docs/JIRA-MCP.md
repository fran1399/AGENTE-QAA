# Integración con Jira MCP

| Campo | Valor |
| --- | --- |
| Fecha | 2026-10-22 |
| Estado | **DISEÑADO (no implementado)** — requiere credenciales externas |
| Servidor MCP | `https://api.githubcopilot.com/mcp/readonly` (configurado como `github`) |
| Modo | Solo consulta (read-only). Operaciones de escritura requieren autorización explícita. |
| Credenciales | **Nunca** en el repositorio. OAuth mediante `/mcps` en el cliente OpenCode. |

## 1. Propósito

Conectar AGENTE-QAA con Jira mediante un servidor MCP compatible para
consultar proyectos e incidencias, vincular resultados QA con incidencias
existentes y establecer trazabilidad entre Test Cases, ejecuciones, evidencias
e incidencias.

## 2. Diseño inicial (solo consulta)

El servidor MCP `github` (configurado globalmente en
`~/.config/opencode/opencode.json`) apunta a
`https://api.githubcopilot.com/mcp/readonly` con cabeceras
`X-MCP-Toolsets=repos,actions`.

Operaciones inicialmente soportadas (solo lectura):

- **Consulta de proyectos**: listar proyectos Jira disponibles.
- **Consulta de incidencias**: buscar incidencias por JQL, por clave, por
  proyecto, por estado.
- **Consulta de estados**: obtener transiciones y estados válidos de una
  incidencia.
- **Consulta de datos relevantes**: campos, comentarios, adjuntos de una
  incidencia.

Operaciones **pendientes de autorización explícita** (no implementadas):

- Crear incidencias desde resultados QA.
- Modificar campos de incidencias existentes.
- Cerrar o transicionar incidencias.
- Vincular ejecuciones QA con incidencias (crear enlaces).

## 3. Trazabilidad QA → Jira

La trazabilidad se establece mediante metadatos en los reportes QA:

### report.json

```json
{
  "jira_integration": {
    "enabled": false,
    "server": "https://api.githubcopilot.com/mcp/readonly",
    "operations": ["read_only"],
    "note": "Vinculación QA→Jira pendiente de credenciales y autorización"
  }
}
```

### report.html

Sección informativa que indica si la integración Jira está activa y qué
operaciones están disponibles.

### JUnit XML

Propiedades de suite `jira.enabled`, `jira.server`, `jira.operations`.

## 4. Gestión de errores y permisos

- **Errores de conexión**: reportados como `TEST_INFRASTRUCTURE`, no como
  fallos de aplicación.
- **Errores de permisos**: reportados como `BLOCKED` con causa explícita.
- **Sin credenciales**: la integración se reporta como `NOT VERIFIED`, no como
  `PASS`.
- **Nunca** se almacenan tokens, contraseñas ni claves API en archivos
  versionados.

## 5. Flujo de autorización

1. Usuario configura el servidor MCP mediante `opencode mcp add`.
2. Si el servidor requiere autenticación OAuth, el cliente OpenCode gestiona el
   flujo de inicio de sesión (`/mcps` → seleccionar servidor → sign in).
3. Las operaciones de escritura (crear/modificar/cerrar incidencias) requieren
   autorización explícita del usuario antes de ejecutarse.
4. Cada operación de escritura se documenta con: incidencia afectada, campo
   modificado, valor anterior, valor nuevo, responsable y fecha.

## 6. Limitaciones

- El servidor MCP configurado es de tipo `remote` y puede requerir
  autenticación OAuth.
- No se implementó código de cliente Jira específico; la integración se realiza
  a través del servidor MCP genérico.
- Las operaciones de escritura están preparadas documentalmente pero no
  implementadas en código.
- No se garantiza la disponibilidad del servidor remoto.
