# M-45.7.6 — Validación integral (Fase C)

**Fecha:** 2026-12-15 · Este documento registra la evidencia de las corridas de esta fase
y de las fases M-45.7.1→M-45.7.5 inmediatamente previas (mismo árbol salvo docs).

## Typecheck y builds

- `npm run typecheck` — **PASS** (esta fase, tras los documentos).
- Builds runner/pipeline/API/Dashboard — **PASS** en cada fase M-45.7.x.

## Suites por fase (resultados registrados)

| Fase | Tests nuevos | Serial | Paralela |
|---|---|---|---|
| M-45.7.1 sandbox | 6/6 | 626/626 (11.3m) | 626/626 (5.3m) |
| M-45.7.2 claves/envelope | 6/6 | 632/632 (11.9m) | 632/632 (4.9m) |
| M-45.7.3 identidad OIDC | 6/6 | 638/638 (11.6m) | 638/638 (6.2m) |
| M-45.7.4 conectores | 6/6 | 644/644 (11.2m) | 644/644 (5.7m) |
| M-45.7.5 transporte | 5/5 | 649/649 (12.4m) | 647 pass, 1 fail LLM latencia (`m42.4` t3, PASS aislado), 1 did-not-run |

Dirigidas por fase: runtime 11/11 · enterprise/claves 38/38 · identidad 51/51 · conectores 52/52 · transporte/enterprise 45/45.

## Tres modos operativos

Demostrados dentro de las suites completas de cada fase (manual, visual y autónomo con
agentes reales vía OpenCode CLI), con el proveedor **local** de sandbox por defecto.
El modo Docker no pudo ejercitarse (sin daemon): `NOT VERIFIED`.

## Aislamiento, permisos, conectores, autenticación, transporte

Cubiertos por las suites específicas de cada fase (ver matriz de trazabilidad):
aislamiento entre proyectos (vaults/stores/tmp), permisos M-34 (403 cross-project,
viewer no escribe), conectores (auth HTTP local, SSRF, sin secretos en respuestas),
autenticación (OIDC local firmado + negativos), transporte (TLS openssl local:
válido/expirado/desconocida/hostname, fail-closed por perfil, headers, shutdown).

## Clasificación de fallos encontrados en el camino

- `TEST_BUG` corregidos en tests: mapeo de campos nuevos en handlers (`assigned_to` en sesión anterior), selectores ambiguos, fixture TLS (cadena CA→hoja, CA como Buffer).
- `PRODUCT_BUG` menores corregidos en raíz: `updated_at` monótono (M-45.6.1), contexto `resolveSecret` no propagado al probe (M-45.7.4), `key_version` ausente en decrypt (M-45.7.2).
- `TEST_INFRASTRUCTURE`/`ENVIRONMENT`: timeouts de tarea LLM bajo carga paralela
  (M-44.1, documentados; no recurrentes en M-45.7.x), teardown Firefox en matrices.
- Sin `FAIL` abiertos al cierre de cada fase.

## Nota sobre M-45.7.5 paralela (resuelta en esta auditoría)

La corrida paralela de M-45.7.5 terminó **647 PASS, 1 FAIL (`m42.4` t3 autónomo UI),
1 DID NOT RUN** (5.8m). Clasificación: **TEST_INFRASTRUCTURE** (timeout/latencia LLM
bajo paralelismo): el mismo test **PASS aislado (1.2m)** al reproducirlo en esta
auditoría, y la serial de M-45.7.5 fue 649/649. No es un defecto de producto.

## Regresión de cierre M-45.7.6 (esta auditoría)

| Corrida | Resultado |
|---|---|
| Typecheck + builds runner/pipeline/API/Dashboard | **PASS** |
| Dirigidas de seguridad (m4571+m4572+m4573+m4574+m4575+m43×2) | **40/40 PASS** |
| Serial completa (`--workers=1`, 649 tests) | **649/649 PASS** (11.7m) |
| Paralela completa (649 tests) | **649/649 PASS** (4.9m) |

Sin fallos y sin did-not-run en la corrida de cierre. No se tocaron workers, timeouts ni
expectativas. Las tres pruebas autónomas dependientes de LLM pasaron dentro de la
paralela de cierre (la degradación de latencia de M-44.1/M-45.7.5 no recurrió).
