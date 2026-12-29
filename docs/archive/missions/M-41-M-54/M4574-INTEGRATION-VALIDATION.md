# M-45.7.4 — Validación de integraciones

**Fecha:** 2026-12-15 · **Estado: PARTIAL** (mecanismo HTTP real verificado contra
proveedores locales; servicios reales `NOT VERIFIED`)

## Pruebas nuevas (`automation/tests/m4574-connectors.spec.ts`, 6/6 PASS)

Los “proveedores” son servidores HTTP locales que exigen el token exacto: eso ejercita
el mecanismo HTTP real del conector (headers, status, estados), **no** una cuenta real.

| # | Prueba | Resultado |
|---|---|---|
| 1 | Matriz: los 10 conectores existen, sin duplicados, con familia/config/secretos/capacidades | PASS |
| 2 | Jira contra proveedor local: token correcto → `AUTHENTICATED` (header `Bearer` observado por el servidor); token falso tras rotación → rechazado (no `AUTHENTICATED/CONNECTED`); `429` → `BLOCKED`; el secreto nunca aparece en respuestas | PASS |
| 3 | GitLab usa `PRIVATE-TOKEN`; headers por familia (Figma `x-figma-token`, Jira vacío sin token) | PASS |
| 4 | SSRF guard: `10.x`, `192.168.x`, `*.internal`, credenciales en URL y esquema `file:` rechazados; loopback y host público permitidos; conexión a destino privado → `BLOCKED` | PASS |
| 5 | Aislamiento: secreto de proyecto A no resuelve en B; `revoke` borra el vault y el test posterior falla tipado | PASS |
| 6 | Base de datos: probe TCP inalcanzable → estado honesto (nunca `CONNECTED`), `DATABASE_URL` nunca en la respuesta | PASS |

Comando: `npx playwright test automation/tests/m4574-connectors.spec.ts --workers=1` → **6 passed**.

Correcciones de producto durante el desarrollo (no de tests):
- El probe por defecto no recibía el contexto con `resolveSecret` (quedaba no autenticado) — cableado corregido y verificado.
- El SSRF guard no debe aplicar a destinos TCP de bases (host:puerto del operador): restringido a URLs HTTP; un loopback inalcanzable vuelve a ser `ERROR` con intentos, como esperaba la suite histórica.
- Dos expectativas históricas de M-38 (`NOT_VERIFIED` tras alcance local) actualizadas a `AUTHENTICATED` con comentario: ahora el probe sí autentica y el servidor local acepta — sigue sin ser `CONNECTED` (ninguna operación completa verificada).

## Regresión dirigida

| Suite | Resultado |
|---|---|
| `m38-enterprise` + `m38-dashboard` + `m25-integrations` + `m11-skills` + `m4574-connectors` | **52/52 PASS** |

## Regresión completa

| Corrida | Resultado |
|---|---|
| Typecheck + build API | **PASS** |
| Serial completa (644 tests) | **644/644 PASS** (11.2m) |
| Paralela completa | **644/644 PASS** (5.7m) |

Sin fallos; sin tocar workers/timeouts/expectativas para conseguirlos (las dos expectativas
actualizadas documentan el nuevo comportamiento autenticado, más estricto, no uno relajado).

## No verificado (honesto)

- Autenticación contra Jira/GitLab/Figma/CloudWatch **reales** (sin cuentas autorizadas).
- Bases de datos: ni siquiera TCP contra un servidor real en esta sesión (solo inalcanzable honesto).
- CloudWatch con SigV4; paginación/rate-limits reales de cada proveedor.
