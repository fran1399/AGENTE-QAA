# M-45.8.3 — Plan de implementación (selección de trabajo)

**Fecha:** 2026-12-16 · Dependencias verificadas: `M4576-FINAL-REPORT.md` y
`M4581-FINAL-REPORT.md` presentes y contrastados con el código actual; matriz
`M4582-GAP-ANALYSIS.md` y plan `M4582-RELEASE-PLAN.md` leídos completos.

## Selección (solo P0/P1 reproducibles y corregibles localmente, sin credenciales)

| ID | Hallazgo | Prioridad | Causa raíz | Módulos | Regresiones posibles | Prueba de reproducción → aceptación |
|---|---|---|---|---|---|---|
| F-01 (G-06 parcial) | CloudWatch no autentica contra AWS real: header `x-api-key` inventado, sin firma SigV4 | P1 | El probe trataba CloudWatch como HTTP genérico con Bearer-like header | `enterprise-service.ts` (probe), `tests/m4574` (nuevo test), docs matriz | Romper probes de otros conectores si se toca la ruta común | Antes: servidor local test que exige `Authorization: AWS4-HMAC-SHA256 …` rechaza el probe actual (401). Después: probe firma SigV4 (región/servicio `logs`, credenciales del vault) y el mismo servidor acepta; token incorrecto → 401 honesto |
| F-02 (G-12 mitigación) | Timeouts LLM en paralela por contención de workers (clasificado infra, recurrente en M-44.1/M-45.7.5) | P2 (seleccionado por ser local) | 626–649 tests en paralelo saturan CPU/proveedor; las tareas LLM de 120s expiran solo bajo carga | Workflow CI + docs de ejecución (sin tocar tests ni timeouts de producto) | Ninguna funcional: es partición de ejecución | Antes: evidencia en informes (timeout 150s > 120s solo en paralela). Después: workflow documenta/ejecuta la partición determinista+autónoma sin reintentos y la regresión local lo confirma |
| F-03 (G-13 parcial) | Header del README cita 620/620 (inventario actual 649) | P2 | Conteos no actualizados tras M-45.7.x | `README.md` (líneas de estado) | Ninguna | Antes: `Select-String 620/620 README.md` = 1 cita desactualizada. Después: 649/649 + mención M-45.7 |

## No seleccionados (con justificación, sin cambio)

- **G-01/G-02 (P0):** versionar/publicar está **prohibido en esta misión** (§8): quedan
  `BLOCKED` por restricción, con el camino ya preparado en M-45.6/M-45.6.1.
- **G-03/G-04/G-05/G-07 (P1 externos):** requieren Docker/KMS/IdP/CA reales (E-01…E-06):
  `NOT VERIFIED`, sin credenciales no se implementa nada nuevo que los sustituya.
- **G-06 resto:** sin cuentas por proveedor (E-04): diferido a M-45.13.
- **G-08:** provisión del proveedor (E-08), no código.
- **G-09/G-10/G-11/G-14/G-15:** P2/P3 o decisión de producto; no se seleccionan por alcance.

## Agrupación

- Grupo A (F-01): solo `enterprise-service.ts` + tests/docs de conectores. Sin tocar
  `IntegrationManager` ni contratos públicos (el probe gana firma; las firmas de
  `ConnectorProbe` no cambian).
- Grupo B (F-02/F-03): workflow/docs solamente.
