# M-39 - Decision MCP

## Estado

`opencode.json` declara `context7` remoto, `disabled: true`. No hay herramientas MCP verificadas ni credenciales.

## Decision

**Mantener MCP deshabilitado** por defecto hasta que exista una necesidad de producto demostrada y un entorno autorizado.

Motivos: superficie externa, autenticacion no verificada, dependencia de red, riesgo de exposicion de datos y ausencia de tools MCP reales en la arquitectura actual. `MCPBase` es una abstraccion; no es una conexion.

## Si se habilita

- Solo en entorno autorizado.
- Probe real de listado de tools y una operacion read-only.
- Permisos minimos y aprobacion M-34 para escrituras.
- Timeout/errores y auditoria.
- Nunca declarar CONNECTED por configuracion.

Estado: **BLOCKED_EXTERNAL / NOT_VERIFIED**.
