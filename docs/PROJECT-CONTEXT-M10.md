# Contexto Independiente por Proyecto (M-10)

| Campo | Valor |
| --- | --- |
| Fecha | 2026-12-01 |
| Estado | **IMPLEMENTADO** |
| Archivos | `automation/runner/global-context.ts`, `automation/runner/project-context.ts`, `automation/runner/project-registry.ts`, `automation/runner/project-types.ts` |
| Schemas | `qa/schema/project-context.schema.json`, `qa/schema/project-registry.schema.json` |

## 1. Propósito

Permitir que AGENTE-QAA administre múltiples proyectos de forma independiente, cada uno con su propio contexto operativo completo, aislando completamente el contexto global del sistema del contexto particular de cada aplicación.

## 2. Separación de Contextos

### Contexto Global (AGENTE-QAA)
Contiene arquitectura, agentes, contratos, reglas y funcionamiento general del sistema. Es compartido por todos los proyectos y es de solo lectura para operaciones de proyecto.

### Contexto de Proyecto
Contiene información, reglas, configuraciones y conocimiento exclusivo de cada aplicación:
- Identificación y descripción del proyecto
- Arquitectura y tecnologías
- Reglas de negocio
- Historias de usuario y criterios de aceptación
- Convenciones de desarrollo y QA
- Ambientes y configuraciones
- Datos de prueba y restricciones
- Documentación funcional y técnica
- Integraciones habilitadas
- Baselines, evidencias, reportes y configuraciones propias (M-08, M-09)
- Conocimiento acumulado durante las ejecuciones

## 3. Aislamiento por Proyecto

Cada proyecto tiene su propio directorio bajo `automation/.projects/<project_id>/`:

```
automation/.projects/
  <project_id>/
    context.json          # Contexto completo del proyecto
    baselines/            # Baselines M-08 aislados por proyecto
    stores/               # Stores de auto-healing M-05 aislados por proyecto
    evidence/             # Evidencias aisladas por proyecto
    reports/              # Reportes aislados por proyecto
```

### Reglas de aislamiento
- Los baselines de M-08 son por proyecto; no se comparten entre proyectos sin copia explícita.
- Los stores de auto-healing de M-05 son por proyecto.
- Las evidencias y reportes se escriben en directorios aislados por proyecto.
- El conocimiento acumulado (hallazgos, lecciones, issues conocidos) es exclusivo de cada proyecto.

## 4. Uso del Runner con Proyecto

```
# Ejecutar con un proyecto específico
node automation/.dist/runner/runner.js --suite <id> --project PROJ-001 --browsers chromium,firefox

# El runner usa automáticamente:
# - Los baselines del proyecto para M-08
# - Los stores de auto-healing del proyecto para M-05
# - El directorio de evidencias del proyecto
# - El directorio de reportes del proyecto
```

## 5. Operaciones del Registro de Proyectos

- `listProjects()`: Lista todos los proyectos registrados con su estado.
- `createProject()`: Crea un nuevo contexto de proyecto aislado.
- `getProjectContext()`: Obtiene el contexto completo de un proyecto.
- `updateProjectContext()`: Actualiza el contexto de un proyecto existente.
- `deleteProject()`: Elimina un proyecto y todo su contexto aislado (operación destructiva).
- `setActiveProject()`: Establece el proyecto activo para operaciones del runner.
- `getActiveProjectId()`: Obtiene el ID del proyecto actualmente activo.
- `hasActiveProject()`: Verifica si hay un proyecto activo.

## 6. Contratos

| Schema | Archivo | Descripción |
|--------|---------|-------------|
| Project Context | `qa/schema/project-context.schema.json` | Contexto operativo completo de un proyecto |
| Project Registry | `qa/schema/project-registry.schema.json` | Registro de proyectos activos y su contexto |

## 7. Integración con M-01 a M-09

M-10 es completamente compatible con todos los módulos anteriores:
- M-01: Los schemas de proyecto son válidos para el validador de contratos.
- M-02: Los reportes se escriben en el directorio de reportes del proyecto.
- M-05: Los stores de auto-healing son aislados por proyecto.
- M-07: La matriz multi-navegador usa los browsers del contexto del proyecto.
- M-08: Los baselines son aislados por proyecto.
- M-09: La configuración de accesibilidad es por proyecto.

## 8. Limitaciones

- Los proyectos no comparten baselines entre sí automáticamente.
- Un proyecto no puede acceder al contexto de otro proyecto.
- La eliminación de un proyecto borra todos sus baselines, stores, evidencias y reportes.
