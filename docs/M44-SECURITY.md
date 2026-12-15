# M-44 — Security

**QANTERA** · 2026-12-10 · Estado: **PARTIAL** (bloqueo externo de cuota LLM; seguridad local verificada)

> Especificacion recibida truncada en Fase E; esta seccion sigue el patron de seguridad
> de los modulos previos del repo, reutilizando RBAC M-31/M-34 sin permisos nuevos.

## Permisos (reutilizados, sin permisos nuevos)

| Operacion | Permiso | Politica M-34 |
|---|---|---|
| Leer planes/plantillas/datasets/defectos/comentarios/cobertura | `catalog:read` (cobertura: `project:read`) | — |
| Escribir planes/plantillas/datasets/requisitos/vinculos, generar desde OpenAPI | `catalog:manage` | `catalog:manage` |
| Crear defectos, cambiar su estado, comentar | `execution:create` | — (permiso de ruta; el dispatcher audita) |
| Generar automatizaciones desde historias | `automation:generate` | patron existente de `automations/generate` |
| Recomendaciones de agentes | `agent:read` | — |
| Consistencia de mision | `mission:read` | — |

## Controles verificados

- **Aislamiento por proyecto**: todo vive en el `data_root`/`test-management.json` del
  proyecto; un viewer de PROJ-API recibe **403** sobre el proyecto dinamico (verificado
  en test 2: el 403 inicial era el comportamiento correcto y el test se ajusto a admin).
- **Validaciones en servidor** (allow-list en validadores): nombres unicos (409),
  dependencias circulares (409), dependencias inexistentes (404), campos de dataset por
  patron (400), severidad fuera de catalogo (400), comentario vacio (400).
- **Sin secretos**: datasets solo guardan esquema (nombres de campo); la preview es
  sintetica determinista; la clave maestra y tokens nunca entran a estas entidades
  (ademas el runtime de agentes ya no hereda secretos del entorno, M-43).
- **Defectos honestos**: crear exige ejecucion existente en M-30 (404 si no existe;
  503 si M-30 no esta configurado). Un FAIL se registra como fallo observado en
  conocimiento (`FAIL != APP_BUG`), nunca como bug confirmado.
- **Generacion responsable**: OpenAPI crea casos `INACTIVE` (no ejecutables hasta
  activacion humana); historias generan artefactos M-28 `GENERATED` sin ejecutar ni
  incorporarlos a suites. Nada modifica suites existentes automaticamente.
- **Recomendaciones sin capacidades inventadas**: solo work_types/skills declarados en
  el registro real; salida auditada como cualquier GET del dispatcher.
- **Consistencia sin auto-aceptacion**: las flags exigen revision de qa-lead/qa-reviewer;
  el sistema no resuelve contradicciones ni acepta conclusiones sin evidencia.
- **Comentarios**: autor = subject autenticado (no falsificable por body); viewer lee, no escribe (403 verificado).

## Riesgos residuales (heredados, sin cambios en M-44)

- Agentes sin sandbox de SO (solo scrubbing de entorno M-43); token Dashboard en memoria.
- KMS/HSM e IdP/SSO/MFA externos no verificados; conectores sin autenticar; CI remoto no verificado.
- **Cuota LLM externa agotada** (429 free-tier, reset ~19h; DeepSeek almacenado invalido 401):
  bloquea la revalidacion autonoma real hoy — no es un riesgo de codigo, es dependencia externa expirada.
- Conocimiento: las entradas `CONFIRMED` por ejecucion se apoyan en artefactos del runner;
  una clasificacion erronea del runner se propagaria como observacion confirmada (mitigado:
  el valor guarda `failure_classification` y la nota `FAIL != APP_BUG`).
