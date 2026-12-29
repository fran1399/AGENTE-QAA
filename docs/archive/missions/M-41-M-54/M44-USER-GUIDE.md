# M-44 — User Guide (Studio QA y trabajo de equipo)

**QANTERA** · 2026-12-10 · Estado: **PARTIAL** (ver Validacion: bloqueo de cuota LLM externo)

> Guia para el alcance visible de la especificacion (Fases A–E). El texto recibido llego
> truncado en «Filt…» dentro de la Fase E; la seccion de equipos se completo con filtros
> y vista personal por asignado, coherente con el resto del producto.

## Studio QA (nueva seccion «Studio QA»)

### Planes de prueba
**Nuevo plan de prueba**: nombre, objetivo y suites (checks) → *Guardar plan*.
La tabla permite activar/desactivar y archivar (logico: las suites no se tocan).

### Requisitos y cobertura (M-10)
- *Crear requisito*: titulo + criterios de aceptacion (uno por linea).
- La tabla **Requisitos y cobertura** muestra por historia: criterios, casos vinculados
  (con ✕ para desvincular), vinculados ejecutados y brecha (`SIN COBERTURA` si tiene
  criterios pero ningun caso vinculado existente).
- *Vincular caso*: elegi historia y caso → *Vincular caso*.
- *Generar automatizaciones desde historias*: crea propuestas M-28 por criterio
  (descubrir→disenar→generar). Quedan como automatizaciones GENERATED para revisar en
  **Automatizaciones**; no se ejecutan ni entran a suites solas.

### Plantillas de casos
- *Guardar plantilla*: nombre, objetivo, pasos (uno por linea), esperado, prioridad y tipo
  (incl. **EXPLORATORY** para sesiones exploratorias).
- *Aplicar plantilla*: elegi plantilla + suite destino (+ nombre opcional) → crea el caso real.

### Datos de prueba
- *Guardar dataset*: nombre, tipo, campos (separados por coma) y restricciones.
  Solo se guarda el **esquema** (nombres de campo), nunca valores reales.
- *Vista previa* en la tabla: 3 filas **sinteticas** derivadas del nombre de campo
  (ej. `email → user1@example.com`). No aptas para produccion.

### Defectos (triage)
- *Nuevo defecto*: titulo, ID de ejecucion (**debe existir** en el proyecto), caso opcional
  y severidad. Nace en `OPEN`; avanza con *Siguiente estado* (OPEN→IN_TRIAGE→RESOLVED→CLOSED→OPEN).
- Un FAIL de ejecucion **no** es un bug confirmado: el defecto es el inicio del triage con evidencia.

### Inteligencia de agentes
- Escribi un objetivo y *Recomendar especialistas*: veras agentes reales del registro con
  su puntaje y por que (capacidades/skills declaradas que coinciden). qa-lead aparece
  como coordinador cuando el objetivo implica delegacion a varios especialistas.
- *Buscar duplicados*: pares de casos con similitud ≥0.7 (nombre+pasos+esperado) para revisar.
- *Actividad reciente*: ultimos eventos M-29 del proyecto.

## Suites y casos: equipo

- **Asignado a** y **Depende de** en el formulario de caso (IDs TC-… separados por coma).
  Las dependencias entre casos de la seleccion se ejecutan en orden topologico.
- Filtro **Filtrar por asignado**: todos, *Mis casos asignados* (tu subject), sin asignar o un responsable.
- **Comentarios** por caso: hilo del equipo; podes escribir si tu rol tiene `execution:create`.
- **Sugerir negativos**: propuestas (vacios, formato invalido, sin permisos, borde numerico)
  con *Crear caso borrador* → nace **INACTIVE** para tu revision antes de activarlo.

## Consistencia de misiones

En **Misiones → detalle**, la tarjeta **Consistencia IA (M-44)** muestra flags por reglas:
`NO_EVIDENCE` (completada sin salida suficiente), `CONTRADICTORY_BLOCK` (tareas con
blocked=true y false a la vez), `MISSING_EVIDENCE_FILES` y `PLAN_RUNTIME_MISMATCH`.
No resuelve nada solo: es la lista de revision para qa-lead/qa-reviewer.

## Conocimiento (Memoria)

Las ejecuciones visuales reales alimentan la base de conocimiento del proyecto
(PASS → caso verificado; FAIL/ERROR → defecto observado), visible en **Memoria y
conocimiento** separando confirmado/pendiente. Por proyecto: nunca se mezclan datos
entre proyectos.
